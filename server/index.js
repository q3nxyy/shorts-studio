import 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { v4 as uuid } from 'uuid';
import {
  BANNERS_DIR,
  BG_VIDEOS_DIR,
  EXPORTS_DIR,
  REACTIONS_DIR,
  RENDERS_DIR,
  ROOT_DIR,
  UPLOADS_DIR,
  ensureStorageDirs,
  getDb,
  updateDb,
} from './store.js';
import { applyCampaignToClip, computeFreezeDurationSec } from './campaigns.js';
import { captureThumbnail, probeMedia } from './ffmpeg.js';
import { autoSliceVideo } from './slicer.js';
import { startUrlDownload } from './downloader.js';
import { generateSatisfyingVideo } from './generator.js';
import { generateSubtitlesForClip, parseSrt } from './subtitles.js';
import { renderShortClip } from './renderer.js';
import { executePublishJob, startScheduler } from './scheduler.js';
import { exchangeYouTubeCode, fetchYouTubeChannel, getYouTubeAuthUrl } from './publishers/youtube.js';
import { exchangeInstagramCode, getInstagramAuthUrl } from './publishers/instagram.js';
import { exchangeTikTokCode, fetchTikTokProfile, generatePkcePair, getTikTokAuthUrl } from './publishers/tiktok.js';

const pkceVerifiers = new Map();

const PORT = Number(process.env.PORT || 3001);
const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (!req.path.startsWith('/api/')) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' http://localhost:* http://127.0.0.1:* https://api.github.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self';",
    );
  }
  next();
});
app.use(cors());
app.use(express.json({ limit: '10mb' }));

await ensureStorageDirs();

app.use('/media/uploads', express.static(UPLOADS_DIR));
app.use('/media/bg-videos', express.static(BG_VIDEOS_DIR));
app.use('/media/reactions', express.static(REACTIONS_DIR));
app.use('/media/banners', express.static(BANNERS_DIR));
app.use('/media/renders', express.static(RENDERS_DIR));
app.use('/media/exports', express.static(EXPORTS_DIR));

function makeStorage(destDir) {
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, destDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || '.bin';
      const safeBase = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
      cb(null, `${Date.now()}-${uuid().slice(0, 8)}-${safeBase}${ext}`);
    },
  });
}

const uploadVideo = multer({ storage: makeStorage(UPLOADS_DIR), limits: { fileSize: 4 * 1024 * 1024 * 1024 } });
const uploadBgVideo = multer({ storage: makeStorage(BG_VIDEOS_DIR), limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
const uploadReactionVideo = multer({ storage: makeStorage(REACTIONS_DIR), limits: { fileSize: 500 * 1024 * 1024 } });
const uploadBanner = multer({ storage: makeStorage(BANNERS_DIR), limits: { fileSize: 200 * 1024 * 1024 } });

function sanitizeSettings(settings) {
  return {
    hasGeminiKey: Boolean(settings.geminiApiKey),
    hasOpenaiKey: Boolean(settings.openaiApiKey),
    publicBaseUrl: settings.publicBaseUrl || `http://localhost:${PORT}`,
    youtube: {
      clientId: settings.youtube.clientId || '',
      hasClientSecret: Boolean(settings.youtube.clientSecret),
      connected: Boolean(settings.youtube.accessToken || settings.youtube.refreshToken),
      channelTitle: settings.youtube.channelTitle || '',
    },
    instagram: {
      appId: settings.instagram.appId || '',
      hasAppSecret: Boolean(settings.instagram.appSecret),
      igUserId: settings.instagram.igUserId || '',
      connected: Boolean(settings.instagram.accessToken && settings.instagram.igUserId),
      username: settings.instagram.username || '',
    },
    tiktok: {
      clientKey: settings.tiktok.clientKey || '',
      hasClientSecret: Boolean(settings.tiktok.clientSecret),
      connected: Boolean(settings.tiktok.accessToken || settings.tiktok.refreshToken),
      displayName: settings.tiktok.displayName || '',
    },
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

app.get('/api/state', async (_req, res) => {
  const db = await getDb();
  res.json({
    projects: db.projects,
    downloadJobs: db.downloadJobs || [],
    bgVideos: db.bgVideos || [],
    reactionVideos: db.reactionVideos || [],
    banners: db.banners,
    partnerCampaigns: db.partnerCampaigns || [],
    presets: db.presets,
    clips: db.clips,
    publishQueue: db.publishQueue,
    settings: sanitizeSettings(db.settings),
  });
});

app.post('/api/projects/import-url', async (req, res) => {
  try {
    const { url, quality = '1080', startTime = '', endTime = '', target = 'project' } = req.body || {};
    const job = await startUrlDownload({ url, quality, startTime, endTime, target });
    res.json({ job });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/downloads/:id', async (req, res) => {
  await updateDb((db) => {
    db.downloadJobs = (db.downloadJobs || []).filter((j) => j.id !== req.params.id);
  });
  res.json({ ok: true });
});

// --- Projects & Video Upload ---
app.post('/api/projects/upload', uploadVideo.single('video'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Видеофайл не передан' });
    const meta = await probeMedia(req.file.path);
    const id = uuid();
    const thumbName = `thumb-${id}.jpg`;
    const thumbPath = path.join(UPLOADS_DIR, thumbName);
    await captureThumbnail(req.file.path, Math.min(2, meta.duration / 3), thumbPath).catch(() => {});

    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const project = {
      id,
      name: originalName,
      filename: req.file.filename,
      filePath: req.file.path,
      videoUrl: `/media/uploads/${req.file.filename}`,
      thumbUrl: `/media/uploads/${thumbName}`,
      duration: Number(meta.duration.toFixed(2)),
      width: meta.width,
      height: meta.height,
      fps: meta.fps,
      hasAudio: meta.hasAudio,
      sizeBytes: meta.sizeBytes || req.file.size,
      createdAt: new Date().toISOString(),
    };

    await updateDb((db) => {
      db.projects.unshift(project);
    });
    res.json({ project });
  } catch (err) {
    console.error('Upload project error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', async (req, res) => {
  const { id } = req.params;
  let removed = null;
  await updateDb((db) => {
    removed = db.projects.find((p) => p.id === id);
    db.projects = db.projects.filter((p) => p.id !== id);
    db.clips = db.clips.filter((c) => c.projectId !== id);
  });
  if (removed?.filePath) await fs.unlink(removed.filePath).catch(() => {});
  res.json({ ok: true });
});

// --- Auto Slicing ---
app.post('/api/projects/:id/auto-slice', async (req, res) => {
  try {
    const db = await getDb();
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) return res.status(404).json({ error: 'Проект не найден' });

    const {
      mode = 'hybrid',
      targetDurationSec = 35,
      minDurationSec = 15,
      maxDurationSec = 58,
      maxClips = 5,
      presetId = '',
      campaignId = '',
      useActiveCampaign = true,
      autoGenerateSubtitles = true,
      language = 'ru',
      onlyRemaining = false,
    } = req.body || {};

    const activeCampaign = campaignId
      ? (db.partnerCampaigns || []).find((c) => c.id === campaignId)
      : useActiveCampaign
      ? (db.partnerCampaigns || []).find((c) => c.active)
      : null;
    const preset = db.presets.find((p) => p.id === presetId) || db.presets[0];
    const bannersById = new Map((db.banners || []).map((b) => [b.id, b]));
    const freezeSec = computeFreezeDurationSec(
      activeCampaign ? activeCampaign.bannerLayers : preset?.bannerLayers,
      bannersById,
    );

    const requestedTarget = Math.max(10, Number(targetDurationSec));
    const requestedMax = Math.max(requestedTarget, Number(maxDurationSec || requestedTarget));
    const desiredMinTotal = Math.max(8, Math.round(requestedTarget * 0.8));
    const effectiveTarget = Math.max(8, Number((requestedTarget - freezeSec).toFixed(2)));
    const effectiveMax = Math.max(effectiveTarget, Number((requestedMax - freezeSec).toFixed(2)));
    const effectiveMin = Math.min(
      effectiveTarget,
      Math.max(Number((effectiveTarget * 0.78).toFixed(2)), Number((desiredMinTotal - freezeSec).toFixed(2))),
    );

    const existingClips = (db.clips || []).filter((c) => c.projectId === project.id);
    const startOffsetSec = onlyRemaining
      ? existingClips.reduce((m, c) => Math.max(m, Number(c.endSec || 0)), 0)
      : 0;
    if (onlyRemaining && project.duration - startOffsetSec < effectiveMin) {
      return res.status(400).json({ error: 'Оставшаяся часть видео короче минимальной длины клипа — ролик уже нарезан до конца.' });
    }

    const effectiveMaxClips = onlyRemaining
      ? Math.min(40, Math.max(Number(maxClips || 5), Math.ceil((project.duration - startOffsetSec) / Math.max(8, effectiveMin))))
      : Number(maxClips);
    const clipNumberOffset = onlyRemaining ? existingClips.length : 0;

    const result = await autoSliceVideo({
      project,
      mode,
      targetDurationSec: effectiveTarget,
      minDurationSec: effectiveMin,
      maxDurationSec: effectiveMax,
      maxClips: effectiveMaxClips,
      geminiApiKey: db.settings.geminiApiKey,
      startOffsetSec,
      clipNumberOffset,
    });
    const bgVideos = db.bgVideos || [];
    const createdClips = [];

    for (let idx = 0; idx < result.segments.length; idx++) {
      const seg = result.segments[idx];
      let subs = [];
      if (autoGenerateSubtitles && project.hasAudio) {
        const subRes = await generateSubtitlesForClip({
          videoPath: project.filePath,
          startSec: seg.startSec,
          endSec: seg.endSec,
          openaiApiKey: db.settings.openaiApiKey,
          geminiApiKey: db.settings.geminiApiKey,
          language,
        }).catch(() => ({ subtitles: [] }));
        subs = subRes.subtitles || [];
      }

      const initialTextLayers =
        Array.isArray(preset?.textLayers) && preset.textLayers.length > 0
          ? structuredClone(preset.textLayers)
          : [];

      let baseClip = {
        id: uuid(),
        projectId: project.id,
        campaignId: '',
        bgVideoId: preset?.bgVideoId || '',
        reactionVideoId: preset?.reactionVideoId || '',
        title: seg.title,
        startSec: seg.startSec,
        endSec: seg.endSec,
        duration: seg.duration,
        score: seg.score,
        reason: seg.reason,
        engine: result.usedEngine,
        layoutMode: preset?.layoutMode || 'blur-fill',
        bannerLayers: structuredClone(preset?.bannerLayers || []),
        textLayers: initialTextLayers,
        ctaBadge: structuredClone(preset?.ctaBadge || {
          enabled: false,
          text: '',
          bgColor: '#ff2e63',
          textColor: '#ffffff',
          position: 'bottom',
          fontSize: 34,
          startSec: 0,
          endSec: 0,
        }),
        subtitleStyle: structuredClone(preset?.subtitleStyle || {
          enabled: Boolean(autoGenerateSubtitles),
          preset: 'viral-yellow',
          fontSize: 58,
          position: 'bottom',
          uppercase: true,
        }),
        subtitles: subs,
        metadata: {
          title: seg.title,
          description: seg.description || '',
          hashtags: seg.hashtags || ['#shorts', '#reels', '#tiktok'],
        },
        status: 'draft',
        renderProgress: 0,
        outputPath: '',
        outputUrl: '',
        error: '',
        createdAt: new Date().toISOString(),
      };

      if (activeCampaign) {
        baseClip = applyCampaignToClip(baseClip, activeCampaign, bgVideos, clipNumberOffset + idx, bannersById);
      }

      createdClips.push(baseClip);
    }

    await updateDb((d) => {
      if (onlyRemaining) d.clips.push(...createdClips);
      else d.clips.unshift(...createdClips);
    });

    res.json({ usedEngine: result.usedEngine, clips: createdClips });
  } catch (err) {
    console.error('Auto-slice error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/clips', async (req, res) => {
  try {
    const db = await getDb();
    const project = db.projects.find((p) => p.id === req.params.id);
    if (!project) return res.status(404).json({ error: 'Проект не найден' });

    const startSec = Math.max(0, Number(req.body?.startSec || 0));
    const endSec = Math.min(project.duration, Math.max(startSec + 2, Number(req.body?.endSec || Math.min(project.duration, startSec + 30))));
    const preset = db.presets[0];
    const activeCampaign = (db.partnerCampaigns || []).find((c) => c.active);

    let clip = {
      id: uuid(),
      projectId: project.id,
      campaignId: '',
      bgVideoId: preset?.bgVideoId || '',
      reactionVideoId: preset?.reactionVideoId || '',
      title: req.body?.title || `Клип ${startSec.toFixed(0)}с–${endSec.toFixed(0)}с`,
      startSec,
      endSec,
      duration: Number((endSec - startSec).toFixed(2)),
      score: 100,
      reason: 'Ручной выбор отрезка',
      engine: 'manual',
      layoutMode: preset?.layoutMode || 'blur-fill',
      bannerLayers: structuredClone(preset?.bannerLayers || []),
      textLayers: structuredClone(preset?.textLayers || []),
      ctaBadge: structuredClone(preset?.ctaBadge || { enabled: false, text: '', bgColor: '#ff2e63', textColor: '#ffffff', position: 'bottom', fontSize: 34, startSec: 0, endSec: 0 }),
      subtitleStyle: structuredClone(preset?.subtitleStyle || { enabled: true, preset: 'viral-yellow', fontSize: 58, position: 'bottom', uppercase: true }),
      subtitles: [],
      metadata: {
        title: req.body?.title || `Новый шортс`,
        description: '',
        hashtags: ['#shorts', '#reels', '#tiktok'],
      },
      status: 'draft',
      renderProgress: 0,
      outputPath: '',
      outputUrl: '',
      error: '',
      createdAt: new Date().toISOString(),
    };

    if (activeCampaign) {
      const bannersById = new Map((db.banners || []).map((b) => [b.id, b]));
      clip = applyCampaignToClip(clip, activeCampaign, db.bgVideos || [], db.clips.length, bannersById);
    }

    await updateDb((d) => { d.clips.unshift(clip); });
    res.json({ clip });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Clips editing, subtitles, rendering ---
app.patch('/api/clips/:id', async (req, res) => {
  const { id } = req.params;
  const patch = req.body || {};
  const updated = await updateDb((db) => {
    const clip = db.clips.find((c) => c.id === id);
    if (!clip) return null;
    const allowed = [
      'title',
      'startSec',
      'endSec',
      'layoutMode',
      'bgVideoId',
      'reactionVideoId',
      'campaignId',
      'bannerLayers',
      'textLayers',
      'ctaBadge',
      'subtitleStyle',
      'subtitles',
      'metadata',
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) clip[key] = patch[key];
    }
    clip.duration = Number(Math.max(1, clip.endSec - clip.startSec).toFixed(2));
    return clip;
  });
  if (!updated) return res.status(404).json({ error: 'Клип не найден' });
  res.json({ clip: updated });
});

app.delete('/api/clips/:id', async (req, res) => {
  await updateDb((db) => {
    db.clips = db.clips.filter((c) => c.id !== req.params.id);
  });
  res.json({ ok: true });
});

app.post('/api/clips/:id/auto-subtitles', async (req, res) => {
  try {
    const db = await getDb();
    const clip = db.clips.find((c) => c.id === req.params.id);
    if (!clip) return res.status(404).json({ error: 'Клип не найден' });
    const project = db.projects.find((p) => p.id === clip.projectId);
    if (!project) return res.status(404).json({ error: 'Исходное видео не найдено' });

    const { transcriptText = '', language = 'ru' } = req.body || {};
    const result = await generateSubtitlesForClip({
      videoPath: project.filePath,
      startSec: clip.startSec,
      endSec: clip.endSec,
      openaiApiKey: db.settings.openaiApiKey,
      geminiApiKey: db.settings.geminiApiKey,
      transcriptText,
      language,
    });

    const updated = await updateDb((d) => {
      const target = d.clips.find((c) => c.id === clip.id);
      if (target) {
        target.subtitles = result.subtitles;
        target.subtitleStyle = { ...target.subtitleStyle, enabled: true };
      }
      return target;
    });

    res.json({ engine: result.engine, subtitles: result.subtitles, clip: updated });
  } catch (err) {
    console.error('Auto-subtitles error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/clips/:id/import-srt', async (req, res) => {
  const { srtText = '' } = req.body || {};
  const subtitles = parseSrt(srtText);
  const updated = await updateDb((d) => {
    const target = d.clips.find((c) => c.id === req.params.id);
    if (target) target.subtitles = subtitles;
    return target;
  });
  if (!updated) return res.status(404).json({ error: 'Клип не найден' });
  res.json({ subtitles, clip: updated });
});

const activeRenderIds = new Set();
let renderWorkerQueue = Promise.resolve();

async function runRenderJob(clipId) {
  const db = await getDb();
  const clip = db.clips.find((c) => c.id === clipId);
  if (!clip) throw new Error('Клип не найден');
  const project = db.projects.find((p) => p.id === clip.projectId);
  if (!project) throw new Error('Проект не найден');

  await updateDb((d) => {
    const t = d.clips.find((c) => c.id === clipId);
    if (t) {
      t.status = 'rendering';
      t.renderProgress = 1;
      t.error = '';
    }
  });

  const bannersById = new Map(db.banners.map((b) => [b.id, b]));
  const bgVideosById = new Map((db.bgVideos || []).map((v) => [v.id, v]));
  const reactionVideosById = new Map((db.reactionVideos || []).map((v) => [v.id, v]));
  let lastSavedPct = 1;
  try {
    const rendered = await renderShortClip({
      clip,
      project,
      bannersById,
      bgVideosById,
      reactionVideosById,
      onProgress: (pct) => {
        const liveTarget = db.clips.find((c) => c.id === clipId);
        if (liveTarget && liveTarget.status === 'rendering') liveTarget.renderProgress = pct;
        if (pct >= lastSavedPct + 5 || pct === 100) {
          lastSavedPct = pct;
          updateDb((d) => {
            const t = d.clips.find((c) => c.id === clipId);
            if (t && t.status === 'rendering') t.renderProgress = pct;
          }).catch(() => {});
        }
      },
    });
    return await updateDb((d) => {
      const t = d.clips.find((c) => c.id === clipId);
      if (t) {
        t.status = 'ready';
        t.renderProgress = 100;
        t.outputPath = rendered.outPath;
        t.outputUrl = rendered.outUrl;
        t.sizeBytes = rendered.sizeBytes;
      }
      return t;
    });
  } catch (err) {
    await updateDb((d) => {
      const t = d.clips.find((c) => c.id === clipId);
      if (t) {
        t.status = 'error';
        t.error = err.message;
      }
    }).catch(() => {});
    throw err;
  }
}

function enqueueRenderJob(clipId) {
  if (activeRenderIds.has(clipId)) return renderWorkerQueue;
  activeRenderIds.add(clipId);
  const task = renderWorkerQueue
    .catch(() => {})
    .then(() => runRenderJob(clipId))
    .catch((err) => {
      console.error(`Render ${clipId} failed:`, err.message);
    })
    .finally(() => {
      activeRenderIds.delete(clipId);
    });
  renderWorkerQueue = task;
  return task;
}

app.post('/api/clips/:id/render', async (req, res) => {
  try {
    if (req.query.sync === '1') {
      const clip = await runRenderJob(req.params.id);
      return res.json({ clip });
    }
    const db = await getDb();
    const t = db.clips.find((c) => c.id === req.params.id);
    if (!t) return res.status(404).json({ error: 'Клип не найден' });
    if (t.status !== 'rendering') {
      await updateDb((d) => {
        const target = d.clips.find((c) => c.id === req.params.id);
        if (target) {
          target.status = 'rendering';
          target.renderProgress = 1;
          target.error = '';
        }
      });
    }
    enqueueRenderJob(req.params.id);
    res.json({ started: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/clips/render-batch', async (req, res) => {
  const { clipIds = [] } = req.body || {};
  const uniqueIds = [...new Set(clipIds.filter(Boolean))];
  await updateDb((d) => {
    for (const id of uniqueIds) {
      const target = d.clips.find((c) => c.id === id);
      if (target && target.status !== 'rendering') {
        target.status = 'rendering';
        target.renderProgress = 1;
        target.error = '';
      }
    }
  });
  for (const id of uniqueIds) {
    enqueueRenderJob(id);
  }
  res.json({ started: true, count: uniqueIds.length });
});

// --- Banners & Presets ---
app.post('/api/banners/upload', uploadBanner.single('banner'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Файл баннера не передан' });
    const ext = path.extname(req.file.originalname).toLowerCase();
    const isVideo = ['.mp4', '.mov', '.webm', '.gif'].includes(ext);
    const meta = await probeMedia(req.file.path).catch(() => ({ width: 800, height: 240, duration: 0 }));
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');

    const banner = {
      id: uuid(),
      name: req.body?.name || originalName,
      filename: req.file.filename,
      filePath: req.file.path,
      url: `/media/banners/${req.file.filename}`,
      mediaType: isVideo ? 'video' : 'image',
      width: meta.width || 800,
      height: meta.height || 240,
      duration: Number(meta.duration || 0),
      hasAudio: Boolean(meta.hasAudio),
      defaultLayer: null,
      createdAt: new Date().toISOString(),
    };

    await updateDb((d) => { d.banners.unshift(banner); });
    res.json({ banner });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/banners/:id', async (req, res) => {
  const patch = req.body || {};
  const updated = await updateDb((d) => {
    const b = d.banners.find((item) => item.id === req.params.id);
    if (!b) return null;
    if (patch.name !== undefined) b.name = patch.name;
    if (patch.duration !== undefined) b.duration = Number(patch.duration);
    if (patch.defaultLayer !== undefined) b.defaultLayer = patch.defaultLayer;
    return b;
  });
  if (!updated) return res.status(404).json({ error: 'Баннер не найден' });
  res.json({ banner: updated });
});

app.delete('/api/banners/:id', async (req, res) => {
  let removed = null;
  await updateDb((d) => {
    removed = d.banners.find((b) => b.id === req.params.id);
    d.banners = d.banners.filter((b) => b.id !== req.params.id);
  });
  if (removed?.filePath) await fs.unlink(removed.filePath).catch(() => {});
  res.json({ ok: true });
});

app.post('/api/presets', async (req, res) => {
  const { name, layoutMode, bgVideoId, reactionVideoId, bannerLayers, textLayers, ctaBadge, subtitleStyle } = req.body || {};
  const preset = {
    id: uuid(),
    name: name || 'Мой рекламный пресет',
    layoutMode: layoutMode || 'blur-fill',
    bgVideoId: bgVideoId || '',
    reactionVideoId: reactionVideoId || '',
    bannerLayers: bannerLayers || [],
    textLayers: textLayers || [],
    ctaBadge: ctaBadge || {},
    subtitleStyle: subtitleStyle || {},
  };
  await updateDb((d) => { d.presets.unshift(preset); });
  res.json({ preset });
});

app.delete('/api/presets/:id', async (req, res) => {
  await updateDb((d) => {
    d.presets = d.presets.filter((p) => p.id !== req.params.id);
  });
  res.json({ ok: true });
});

// --- Background Gameplay / Retention Videos ---
app.post('/api/bg-videos/upload', uploadBgVideo.single('video'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Видеофайл залипалки не передан' });
    const meta = await probeMedia(req.file.path);
    const id = uuid();
    const thumbName = `thumb-${id}.jpg`;
    await captureThumbnail(req.file.path, Math.min(2, meta.duration / 3), path.join(BG_VIDEOS_DIR, thumbName)).catch(() => {});
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');

    const bgVideo = {
      id,
      name: req.body?.name || originalName.replace(/\.[^.]+$/, ''),
      filename: req.file.filename,
      filePath: req.file.path,
      url: `/media/bg-videos/${req.file.filename}`,
      videoUrl: `/media/bg-videos/${req.file.filename}`,
      thumbUrl: `/media/bg-videos/${thumbName}`,
      duration: Number(meta.duration.toFixed(2)),
      width: meta.width,
      height: meta.height,
      createdAt: new Date().toISOString(),
    };

    await updateDb((d) => {
      d.bgVideos = d.bgVideos || [];
      d.bgVideos.unshift(bgVideo);
    });
    res.json({ bgVideo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/bg-videos/generate', async (req, res) => {
  try {
    const {
      style = 'spiral-rings',
      durationSec = 30,
      speed = 'medium',
      paletteKey = 'neon',
      withSound = false,
      title = '',
    } = req.body || {};
    const job = await generateSatisfyingVideo({
      style,
      durationSec: Number(durationSec),
      speed,
      paletteKey,
      withSound: Boolean(withSound),
      title,
    });
    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/bg-videos/:id', async (req, res) => {
  let removed = null;
  await updateDb((d) => {
    removed = (d.bgVideos || []).find((v) => v.id === req.params.id);
    d.bgVideos = (d.bgVideos || []).filter((v) => v.id !== req.params.id);
  });
  if (removed?.filePath) await fs.unlink(removed.filePath).catch(() => {});
  if (removed?.id) await fs.unlink(path.join(BG_VIDEOS_DIR, `thumb-${removed.id}.jpg`)).catch(() => {});
  res.json({ ok: true });
});

// --- Reaction Videos Library (Top 40% looped facecam overlays) ---
app.post('/api/reaction-videos/upload', uploadReactionVideo.single('video'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Видеофайл реакции не передан' });
    const meta = await probeMedia(req.file.path);
    const id = uuid();
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');

    const reactionVideo = {
      id,
      name: req.body?.name || originalName.replace(/\.[^.]+$/, ''),
      filename: req.file.filename,
      filePath: req.file.path,
      url: `/media/reactions/${req.file.filename}`,
      durationSec: Number(meta.duration.toFixed(2)),
      width: meta.width,
      height: meta.height,
      createdAt: new Date().toISOString(),
    };

    await updateDb((d) => {
      d.reactionVideos = d.reactionVideos || [];
      d.reactionVideos.unshift(reactionVideo);
    });
    res.json({ reactionVideo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/reaction-videos/:id', async (req, res) => {
  let removed = null;
  await updateDb((d) => {
    removed = (d.reactionVideos || []).find((v) => v.id === req.params.id);
    d.reactionVideos = (d.reactionVideos || []).filter((v) => v.id !== req.params.id);
  });
  if (removed?.filePath) await fs.unlink(removed.filePath).catch(() => {});
  res.json({ ok: true });
});

// --- Partner Campaigns & Auto-Rules ---
app.post('/api/campaigns', async (req, res) => {
  const body = req.body || {};
  const campaign = {
    id: uuid(),
    name: body.name || 'Новая партнёрка',
    active: Boolean(body.active),
    layoutMode: body.layoutMode || 'split-screen',
    bgVideoId: body.bgVideoId || 'random',
    bannerLayers: body.bannerLayers || [],
    ctaBadge: body.ctaBadge || {
      enabled: true,
      text: 'ПРОМОКОД: BONUS',
      bgColor: '#ff2e63',
      textColor: '#ffffff',
      position: 'top',
      fontSize: 32,
      startSec: 0,
      endSec: 0,
    },
    subtitleStyle: body.subtitleStyle || {
      enabled: true,
      preset: 'viral-yellow',
      fontSize: 56,
      position: 'center',
      uppercase: true,
    },
    rules: {
      safeZone: body.rules?.safeZone || 'split-seam',
      bannerScheduleMode: body.rules?.bannerScheduleMode || 'fixed',
      minClipDurationSec: Number(body.rules?.minClipDurationSec ?? 12),
      minBannerVisibleSec: Number(body.rules?.minBannerVisibleSec ?? 5),
      minBannerWidthPct: Number(body.rules?.minBannerWidthPct ?? 25),
      minBannerAreaPct: Number(body.rules?.minBannerAreaPct ?? 0),
      requiredBannerSpeed: Number(body.rules?.requiredBannerSpeed ?? 1),
      requireChromaKey: Boolean(body.rules?.requireChromaKey),
      requireMidrollFreeze: Boolean(body.rules?.requireMidrollFreeze),
      allowedPlatforms: Array.isArray(body.rules?.allowedPlatforms) ? body.rules.allowedPlatforms : undefined,
      requiredDescriptionAppend: body.rules?.requiredDescriptionAppend || '',
      requiredHashtags: Array.isArray(body.rules?.requiredHashtags) ? body.rules.requiredHashtags : [],
      eridOrMarker: body.rules?.eridOrMarker || '',
    },
  };
  await updateDb((d) => {
    d.partnerCampaigns = d.partnerCampaigns || [];
    if (campaign.active) {
      d.partnerCampaigns.forEach((c) => { c.active = false; });
    }
    d.partnerCampaigns.unshift(campaign);
  });
  res.json({ campaign });
});

app.put('/api/campaigns/:id', async (req, res) => {
  const body = req.body || {};
  const updated = await updateDb((d) => {
    d.partnerCampaigns = d.partnerCampaigns || [];
    const target = d.partnerCampaigns.find((c) => c.id === req.params.id);
    if (!target) return null;
    if (body.active === true) {
      d.partnerCampaigns.forEach((c) => { c.active = false; });
    }
    Object.assign(target, {
      name: body.name ?? target.name,
      active: body.active ?? target.active,
      layoutMode: body.layoutMode ?? target.layoutMode,
      bgVideoId: body.bgVideoId ?? target.bgVideoId,
      bannerLayers: body.bannerLayers ?? target.bannerLayers,
      ctaBadge: body.ctaBadge ?? target.ctaBadge,
      subtitleStyle: body.subtitleStyle ?? target.subtitleStyle,
      rules: body.rules ? { ...target.rules, ...body.rules } : target.rules,
    });
    return target;
  });
  if (!updated) return res.status(404).json({ error: 'Кампания не найдена' });
  res.json({ campaign: updated });
});

app.post('/api/campaigns/:id/activate', async (req, res) => {
  const updated = await updateDb((d) => {
    d.partnerCampaigns = d.partnerCampaigns || [];
    let found = null;
    for (const c of d.partnerCampaigns) {
      c.active = c.id === req.params.id;
      if (c.active) found = c;
    }
    return found;
  });
  if (!updated) return res.status(404).json({ error: 'Кампания не найдена' });
  res.json({ campaign: updated });
});

app.post('/api/campaigns/:id/apply-all', async (req, res) => {
  const { projectId = '' } = req.body || {};
  let count = 0;
  await updateDb((d) => {
    const campaign = (d.partnerCampaigns || []).find((c) => c.id === req.params.id);
    if (!campaign) return;
    const bgVideos = d.bgVideos || [];
    const bannersById = new Map((d.banners || []).map((b) => [b.id, b]));
    d.clips = d.clips.map((clip, idx) => {
      if (projectId && clip.projectId !== projectId) return clip;
      count++;
      return applyCampaignToClip(clip, campaign, bgVideos, idx, bannersById);
    });
  });
  res.json({ ok: true, updatedCount: count });
});

app.delete('/api/campaigns/:id', async (req, res) => {
  await updateDb((d) => {
    d.partnerCampaigns = (d.partnerCampaigns || []).filter((c) => c.id !== req.params.id);
  });
  res.json({ ok: true });
});

// --- Publishing Queue & Scheduler ---
app.post('/api/publish', async (req, res) => {
  try {
    const db = await getDb();
    const {
      clipId,
      platforms = ['youtube', 'instagram', 'tiktok'],
      title,
      description,
      hashtags,
      privacyStatus = 'public',
      mode = 'now', // 'now' | 'schedule' | 'export'
      scheduledAt = '',
    } = req.body || {};

    const clip = db.clips.find((c) => c.id === clipId);
    if (!clip) return res.status(404).json({ error: 'Клип не найден' });
    if (clip.status !== 'ready' || !clip.outputPath) {
      return res.status(400).json({ error: 'Сначала отрендерите клип' });
    }

    const parsedTags = Array.isArray(hashtags)
      ? hashtags
      : String(hashtags || '')
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`));

    const job = {
      id: uuid(),
      clipId,
      clipTitle: clip.title,
      outputUrl: clip.outputUrl,
      platforms,
      title: title || clip.metadata?.title || clip.title,
      description: description ?? clip.metadata?.description ?? '',
      hashtags: parsedTags.length > 0 ? parsedTags : ['#shorts', '#reels', '#tiktok'],
      privacyStatus,
      scheduledAt: mode === 'schedule' ? scheduledAt : '',
      status: mode === 'schedule' ? 'scheduled' : 'queued',
      results: {},
      exportDir: '',
      exportUrl: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await updateDb((d) => { d.publishQueue.unshift(job); });

    if (mode === 'schedule') {
      return res.json({ job });
    }

    const executed = await executePublishJob(job.id, { exportOnly: mode === 'export' });
    res.json({ job: executed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/publish/:id/run', async (req, res) => {
  try {
    const exportOnly = req.query.exportOnly === '1';
    const job = await executePublishJob(req.params.id, { exportOnly });
    res.json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/publish/:id', async (req, res) => {
  await updateDb((d) => {
    d.publishQueue = d.publishQueue.filter((j) => j.id !== req.params.id);
  });
  res.json({ ok: true });
});

// --- Settings & OAuth ---
app.put('/api/settings', async (req, res) => {
  const body = req.body || {};
  const updated = await updateDb((d) => {
    if (body.geminiApiKey !== undefined && body.geminiApiKey !== '') d.settings.geminiApiKey = body.geminiApiKey.trim();
    if (body.openaiApiKey !== undefined && body.openaiApiKey !== '') d.settings.openaiApiKey = body.openaiApiKey.trim();
    if (body.publicBaseUrl !== undefined) d.settings.publicBaseUrl = body.publicBaseUrl.trim();
    if (body.clearGeminiKey) d.settings.geminiApiKey = '';
    if (body.clearOpenaiKey) d.settings.openaiApiKey = '';

    if (body.youtube) {
      if (body.youtube.clientId !== undefined) d.settings.youtube.clientId = body.youtube.clientId.trim();
      if (body.youtube.clientSecret) d.settings.youtube.clientSecret = body.youtube.clientSecret.trim();
      if (body.youtube.disconnect) {
        d.settings.youtube.accessToken = '';
        d.settings.youtube.refreshToken = '';
        d.settings.youtube.channelTitle = '';
      }
    }
    if (body.instagram) {
      if (body.instagram.appId !== undefined) d.settings.instagram.appId = body.instagram.appId.trim();
      if (body.instagram.appSecret) d.settings.instagram.appSecret = body.instagram.appSecret.trim();
      if (body.instagram.igUserId !== undefined) d.settings.instagram.igUserId = body.instagram.igUserId.trim();
      if (body.instagram.accessToken) d.settings.instagram.accessToken = body.instagram.accessToken.trim();
      if (body.instagram.disconnect) {
        d.settings.instagram.accessToken = '';
        d.settings.instagram.username = '';
      }
    }
    if (body.tiktok) {
      if (body.tiktok.clientKey !== undefined) d.settings.tiktok.clientKey = body.tiktok.clientKey.trim();
      if (body.tiktok.clientSecret) d.settings.tiktok.clientSecret = body.tiktok.clientSecret.trim();
      if (body.tiktok.disconnect) {
        d.settings.tiktok.accessToken = '';
        d.settings.tiktok.refreshToken = '';
        d.settings.tiktok.displayName = '';
      }
    }
    return d.settings;
  });

  res.json({ settings: sanitizeSettings(updated) });
});

app.get('/api/oauth/:platform/start', async (req, res) => {
  const { platform } = req.params;
  const db = await getDb();
  const baseUrl = (db.settings.publicBaseUrl || `http://localhost:${PORT}`).replace(/\/$/, '');
  const redirectUri = `${baseUrl}/api/oauth/${platform}/callback`;
  const state = uuid();

  if (platform === 'youtube') {
    if (!db.settings.youtube.clientId) return res.status(400).send('Укажите YouTube Client ID в Настройках');
    return res.redirect(getYouTubeAuthUrl({ clientId: db.settings.youtube.clientId, redirectUri, state }));
  }
  if (platform === 'instagram') {
    if (!db.settings.instagram.appId) return res.status(400).send('Укажите Meta App ID в Настройках');
    return res.redirect(getInstagramAuthUrl({ appId: db.settings.instagram.appId, redirectUri, state }));
  }
  if (platform === 'tiktok') {
    if (!db.settings.tiktok.clientKey) return res.status(400).send('Укажите TikTok Client Key в Настройках');
    const { codeVerifier, codeChallenge } = generatePkcePair();
    pkceVerifiers.set(state, codeVerifier);
    return res.redirect(getTikTokAuthUrl({ clientKey: db.settings.tiktok.clientKey, redirectUri, state, codeChallenge }));
  }
  res.status(400).send('Неизвестная платформа');
});

app.get('/api/oauth/:platform/callback', async (req, res) => {
  const { platform } = req.params;
  const { code, error } = req.query;
  if (error) return res.status(400).send(`OAuth error: ${error}`);
  if (!code) return res.status(400).send('Отсутствует OAuth code');

  try {
    const db = await getDb();
    const baseUrl = (db.settings.publicBaseUrl || `http://localhost:${PORT}`).replace(/\/$/, '');
    const redirectUri = `${baseUrl}/api/oauth/${platform}/callback`;

    if (platform === 'youtube') {
      const tok = await exchangeYouTubeCode({
        clientId: db.settings.youtube.clientId,
        clientSecret: db.settings.youtube.clientSecret,
        code: String(code),
        redirectUri,
      });
      const channelTitle = await fetchYouTubeChannel(tok.access_token);
      await updateDb((d) => {
        d.settings.youtube.accessToken = tok.access_token;
        if (tok.refresh_token) d.settings.youtube.refreshToken = tok.refresh_token;
        d.settings.youtube.expiresAt = Date.now() + Number(tok.expires_in || 3600) * 1000;
        d.settings.youtube.channelTitle = channelTitle;
      });
    } else if (platform === 'instagram') {
      const tok = await exchangeInstagramCode({
        appId: db.settings.instagram.appId,
        appSecret: db.settings.instagram.appSecret,
        code: String(code),
        redirectUri,
      });
      await updateDb((d) => {
        d.settings.instagram.accessToken = tok.accessToken;
        if (tok.igUserId) d.settings.instagram.igUserId = tok.igUserId;
        if (tok.username) d.settings.instagram.username = tok.username;
      });
    } else if (platform === 'tiktok') {
      const stateKey = String(req.query.state || '');
      const codeVerifier = pkceVerifiers.get(stateKey) || '';
      pkceVerifiers.delete(stateKey);
      const tok = await exchangeTikTokCode({
        clientKey: db.settings.tiktok.clientKey,
        clientSecret: db.settings.tiktok.clientSecret,
        code: String(code),
        redirectUri,
        codeVerifier,
      });
      const displayName = await fetchTikTokProfile(tok.access_token);
      await updateDb((d) => {
        d.settings.tiktok.accessToken = tok.access_token;
        d.settings.tiktok.refreshToken = tok.refresh_token || '';
        d.settings.tiktok.expiresAt = Date.now() + Number(tok.expires_in || 86400) * 1000;
        d.settings.tiktok.openId = tok.open_id || '';
        if (displayName) d.settings.tiktok.displayName = displayName;
      });
    }

    res.send(`<!doctype html><html><body style="font-family:sans-serif;background:#111;color:#fff;display:grid;place-items:center;height:100vh"><div><h2>Аккаунт ${platform} подключён!</h2><p>Можно закрыть это окно и вернуться в Shorts Studio.</p><script>if(window.opener){window.opener.postMessage({type:'oauth-done',platform:'${platform}'},'*');setTimeout(()=>window.close(),1200);}</script></div></body></html>`);
  } catch (err) {
    res.status(500).send(`Ошибка авторизации ${platform}: ${err.message}`);
  }
});

// Serve B2B site, local installer downloads, and production Vite build if present
const distSiteDir = path.join(ROOT_DIR, 'dist-site');
const releaseDir = path.join(ROOT_DIR, 'release');
const ALLOWED_RELEASE_DOWNLOADS = new Map([
  ['Shorts.Studio.Setup.1.0.0.exe', 'Shorts Studio Setup 1.0.0.exe'],
  ['Shorts Studio Setup 1.0.0.exe', 'Shorts Studio Setup 1.0.0.exe'],
  ['Shorts.Studio.1.0.0.exe', 'Shorts Studio 1.0.0.exe'],
  ['Shorts Studio 1.0.0.exe', 'Shorts Studio 1.0.0.exe'],
  ['SHA256SUMS.txt', 'SHA256SUMS.txt'],
]);

app.get('/site/downloads/:file', async (req, res) => {
  const mappedName = ALLOWED_RELEASE_DOWNLOADS.get(req.params.file);
  if (!mappedName) {
    return res.status(404).send('File not found');
  }
  const filePath = path.join(releaseDir, mappedName);
  try {
    await fs.access(filePath);
    return res.download(filePath, req.params.file);
  } catch {
    return res.redirect(
      `https://github.com/q3nxyy/shorts-studio/releases/download/v1.0.0/${encodeURIComponent(req.params.file)}`,
    );
  }
});

app.use('/site', express.static(distSiteDir));

const distDir = path.join(ROOT_DIR, 'dist');
app.use(express.static(distDir));

export function startServer(listenPort = PORT) {
  startScheduler();
  return new Promise((resolve, reject) => {
    const server = app.listen(listenPort, () => {
      console.log(`Shorts Studio server running on http://localhost:${listenPort}`);
      resolve({
        port: listenPort,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
    server.on('error', (err) => {
      if (err?.code === 'EADDRINUSE' && listenPort !== 0) {
        const fallback = app.listen(0, () => {
          const actualPort = fallback.address().port;
          console.log(`Shorts Studio server running on http://localhost:${actualPort}`);
          resolve({
            port: actualPort,
            close: () => new Promise((res) => fallback.close(() => res())),
          });
        });
        fallback.on('error', reject);
      } else {
        reject(err);
      }
    });
  });
}

if (!process.versions?.electron) {
  startServer(PORT);
}
