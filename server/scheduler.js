import fs from 'node:fs/promises';
import path from 'node:path';
import { EXPORTS_DIR, getDb, updateDb } from './store.js';
import { uploadYouTubeShort } from './publishers/youtube.js';
import { publishInstagramReel } from './publishers/instagram.js';
import { publishTikTokVideo } from './publishers/tiktok.js';

export async function exportPackForJob(job, clip) {
  const packDir = path.join(EXPORTS_DIR, `pack-${job.id}`);
  await fs.mkdir(packDir, { recursive: true });
  const videoDest = path.join(packDir, path.basename(clip.outputPath));
  await fs.copyFile(clip.outputPath, videoDest);

  const hashtagsLine = (job.hashtags || []).join(' ');
  const captionTxt = [
    `TITLE: ${job.title}`,
    '',
    job.description || '',
    '',
    hashtagsLine,
    '',
    `PLATFORMS: ${(job.platforms || []).join(', ')}`,
  ].join('\n');

  await fs.writeFile(path.join(packDir, 'caption.txt'), captionTxt, 'utf8');
  await fs.writeFile(
    path.join(packDir, 'metadata.json'),
    JSON.stringify({
      jobId: job.id,
      clipId: clip.id,
      title: job.title,
      description: job.description,
      hashtags: job.hashtags,
      platforms: job.platforms,
      videoFile: path.basename(videoDest),
      exportedAt: new Date().toISOString(),
    }, null, 2),
    'utf8',
  );

  return {
    packDir,
    packUrl: `/media/exports/pack-${job.id}/${path.basename(clip.outputPath)}`,
  };
}

export async function executePublishJob(jobId, { exportOnly = false } = {}) {
  const db = await getDb();
  const job = db.publishQueue.find((j) => j.id === jobId);
  if (!job) throw new Error('Задача публикации не найдена');

  const clip = db.clips.find((c) => c.id === job.clipId);
  if (!clip || !clip.outputPath) {
    throw new Error('Сначала отрендерите клип перед публикацией');
  }

  await updateDb((d) => {
    const target = d.publishQueue.find((j) => j.id === jobId);
    if (target) {
      target.status = 'publishing';
      target.updatedAt = new Date().toISOString();
    }
  });

  const exportInfo = await exportPackForJob(job, clip);
  const fullCaption = `${job.title}\n\n${job.description || ''}\n\n${(job.hashtags || []).join(' ')}`.trim();
  const results = { ...(job.results || {}) };

  if (exportOnly) {
    for (const plat of job.platforms) {
      results[plat] = { status: 'exported', message: 'Готовый пак сохранён локально', updatedAt: new Date().toISOString() };
    }
    return updateDb((d) => {
      const target = d.publishQueue.find((j) => j.id === jobId);
      target.status = 'exported';
      target.exportDir = exportInfo.packDir;
      target.exportUrl = exportInfo.packUrl;
      target.results = results;
      target.updatedAt = new Date().toISOString();
      return target;
    });
  }

  let anyFailed = false;
  let anySucceeded = false;
  const freshDb = await getDb();

  for (const plat of job.platforms) {
    try {
      if (plat === 'youtube') {
        const res = await uploadYouTubeShort({
          filePath: clip.outputPath,
          title: job.title,
          description: job.description,
          hashtags: job.hashtags,
          privacyStatus: job.privacyStatus || 'public',
          youtubeConfig: freshDb.settings.youtube,
          onTokenRefresh: async (patch) => {
            await updateDb((d) => Object.assign(d.settings.youtube, patch));
          },
        });
        results.youtube = { status: 'published', url: res.url, id: res.videoId, updatedAt: new Date().toISOString() };
        anySucceeded = true;
      } else if (plat === 'instagram') {
        const base = (freshDb.settings.publicBaseUrl || '').replace(/\/$/, '');
        const publicVideoUrl = `${base}${clip.outputUrl}`;
        const res = await publishInstagramReel({
          publicVideoUrl,
          caption: fullCaption,
          instagramConfig: freshDb.settings.instagram,
        });
        results.instagram = { status: 'published', url: res.url, id: res.mediaId, updatedAt: new Date().toISOString() };
        anySucceeded = true;
      } else if (plat === 'tiktok') {
        const res = await publishTikTokVideo({
          filePath: clip.outputPath,
          caption: fullCaption,
          privacyLevel: job.privacyStatus === 'private' ? 'SELF_ONLY' : 'PUBLIC_TO_EVERYONE',
          tiktokConfig: freshDb.settings.tiktok,
          onTokenRefresh: async (patch) => {
            await updateDb((d) => Object.assign(d.settings.tiktok, patch));
          },
        });
        results.tiktok = { status: 'published', url: res.url, id: res.publishId, updatedAt: new Date().toISOString() };
        anySucceeded = true;
      }
    } catch (err) {
      anyFailed = true;
      results[plat] = { status: 'failed', error: err.message, updatedAt: new Date().toISOString() };
    }
  }

  const finalStatus = anyFailed && !anySucceeded ? 'failed' : anyFailed ? 'partial' : 'published';
  return updateDb((d) => {
    const target = d.publishQueue.find((j) => j.id === jobId);
    target.status = finalStatus;
    target.exportDir = exportInfo.packDir;
    target.exportUrl = exportInfo.packUrl;
    target.results = results;
    target.updatedAt = new Date().toISOString();
    return target;
  });
}

let tickerHandle = null;

export function startScheduler() {
  if (tickerHandle) return;
  tickerHandle = setInterval(async () => {
    try {
      const db = await getDb();
      const now = Date.now();
      const due = db.publishQueue.filter(
        (j) => j.status === 'scheduled' && j.scheduledAt && new Date(j.scheduledAt).getTime() <= now,
      );
      for (const job of due) {
        await executePublishJob(job.id).catch((err) => {
          console.error(`Scheduled publish ${job.id} error:`, err.message);
        });
      }
    } catch (err) {
      console.error('Scheduler tick error:', err.message);
    }
  }, 15_000);
}
