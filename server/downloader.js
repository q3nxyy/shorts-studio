import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { v4 as uuid } from 'uuid';
import { FFMPEG_BIN, captureThumbnail, probeMedia } from './ffmpeg.js';
import { BG_VIDEOS_DIR, REACTIONS_DIR, UPLOADS_DIR, updateDb } from './store.js';

export async function resolveYtDlpBin() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'yt-dlp.exe'),
    'C:\\Program Files\\yt-dlp\\yt-dlp.exe',
  ];

  // Scan WinGet Packages folder (winget adds package folder directly to User PATH)
  const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  if (localAppData && existsSync(packagesDir)) {
    const entries = await fs.readdir(packagesDir).catch(() => []);
    for (const entry of entries) {
      if (entry.startsWith('yt-dlp.yt-dlp')) {
        candidates.unshift(path.join(packagesDir, entry, 'yt-dlp.exe'));
      }
    }
  }

  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }

  // Fallback: check PATH via where.exe
  const fromPath = await new Promise((resolve) => {
    const p = spawn('where.exe', ['yt-dlp'], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('close', (code) => {
      if (code === 0 && out.trim()) resolve(out.trim().split(/\r?\n/)[0].trim());
      else resolve('');
    });
    p.on('error', () => resolve(''));
  });
  if (fromPath) return fromPath;

  throw new Error('yt-dlp не найден. Установите его командой: winget install yt-dlp.yt-dlp');
}

export function validateVideoUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('Некорректный URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Поддерживаются только http:// и https:// ссылки');
  }
  return parsed.toString();
}

function formatSectionArg(startTime, endTime) {
  const s = String(startTime || '').trim();
  const e = String(endTime || '').trim();
  if (!s && !e) return '';
  const startPart = s || '0';
  const endPart = e || 'inf';
  return `*${startPart}-${endPart}`;
}

export async function startUrlDownload({ url, quality = '1080', startTime = '', endTime = '', target = 'project' }) {
  const safeUrl = validateVideoUrl(url);
  const ytDlpBin = await resolveYtDlpBin();
  const jobId = uuid();
  const destDir =
    target === 'bg-video' ? BG_VIDEOS_DIR :
    target === 'reaction-video' ? REACTIONS_DIR :
    UPLOADS_DIR;
  const mediaSubpath =
    target === 'bg-video' ? 'bg-videos' :
    target === 'reaction-video' ? 'reactions' :
    'uploads';

  const job = {
    id: jobId,
    url: safeUrl,
    target,
    quality,
    startTime: String(startTime || '').trim(),
    endTime: String(endTime || '').trim(),
    status: 'downloading',
    progress: 1,
    title: 'Загрузка метаданных...',
    error: '',
    projectId: '',
    createdAt: new Date().toISOString(),
  };

  await updateDb((d) => {
    d.downloadJobs = d.downloadJobs || [];
    d.downloadJobs.unshift(job);
    if (d.downloadJobs.length > 20) d.downloadJobs = d.downloadJobs.slice(0, 20);
  });

  // Run asynchronously so HTTP request returns immediately and UI polls live progress
  (async () => {
    try {
      const prefix = `yt-${Date.now()}-${jobId.slice(0, 8)}`;
      const outTemplate = path.join(destDir, `${prefix}-%(title).50B.%(ext)s`);

      const maxH = quality === '720' ? 720 : quality === '1080' ? 1080 : 2160;
      const formatExpr =
        maxH < 2160
          ? `bv*[height<=${maxH}][ext=mp4]+ba[ext=m4a]/b[height<=${maxH}][ext=mp4]/bv*[height<=${maxH}]+ba/b[height<=${maxH}]/best`
          : 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/best';

      const jsRuntimeArgs = [];
      if (!process.versions?.electron) {
        jsRuntimeArgs.push('--js-runtimes', `node:${process.execPath}`);
      } else if (existsSync('C:\\Program Files\\nodejs\\node.exe')) {
        jsRuntimeArgs.push('--js-runtimes', 'node:C:\\Program Files\\nodejs\\node.exe');
      }

      const args = [
        '--no-playlist',
        '--newline',
        '--encoding', 'utf-8',
        '--windows-filenames',
        '--restrict-filenames',
        ...jsRuntimeArgs,
        '--remote-components', 'ejs:github',
        '--ffmpeg-location', FFMPEG_BIN,
        '-f', formatExpr,
        '--merge-output-format', 'mp4',
        '-o', outTemplate,
        '--print', 'before_dl:%(title)s',
        '--print', 'after_move:filepath',
      ];

      const section = formatSectionArg(startTime, endTime);
      if (section) {
        args.push('--download-sections', section);
      }

      args.push(safeUrl);

      const { downloadedPath, detectedTitle } = await new Promise((resolve, reject) => {
        const proc = spawn(ytDlpBin, args, {
          windowsHide: true,
          env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
        });
        let stdout = '';
        let stderr = '';
        let lastTitle = '';
        let ffTicks = 0;

        const handleLine = (line) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          if (!lastTitle && !trimmed.startsWith('[') && !trimmed.startsWith('WARNING:') && !trimmed.startsWith('ERROR:') && !trimmed.startsWith('frame=') && !existsSync(trimmed)) {
            lastTitle = trimmed.slice(0, 80);
            updateDb((d) => {
              const t = d.downloadJobs?.find((j) => j.id === jobId);
              if (t && lastTitle) {
                t.title = lastTitle;
                if (t.status === 'downloading' && t.progress < 10) t.progress = 10;
              }
            }).catch(() => {});
          }
          const destMatch = line.match(/Destination:\s*(.+)$/);
          if (destMatch && !lastTitle) {
            lastTitle = path.basename(destMatch[1]).replace(/^yt-\d+-[a-f0-9]+-/, '').replace(/\.[^.]+$/, '');
            updateDb((d) => {
              const t = d.downloadJobs?.find((j) => j.id === jobId);
              if (t && lastTitle) t.title = lastTitle;
            }).catch(() => {});
          }
          const pctMatch = line.match(/\[download\]\s+([\d.]+)%/);
          if (pctMatch) {
            const pct = Math.min(98, Math.max(5, Math.round(Number(pctMatch[1]))));
            updateDb((d) => {
              const t = d.downloadJobs?.find((j) => j.id === jobId);
              if (t && t.status === 'downloading') t.progress = pct;
            }).catch(() => {});
          } else if (line.includes('time=') && line.includes('bitrate=')) {
            ffTicks += 1;
            const pct = Math.min(95, 15 + ffTicks * 8);
            updateDb((d) => {
              const t = d.downloadJobs?.find((j) => j.id === jobId);
              if (t && t.status === 'downloading' && pct > t.progress) t.progress = pct;
            }).catch(() => {});
          }
        };

        proc.stdout.on('data', (chunk) => {
          const text = chunk.toString();
          stdout += text;
          text.split(/\r?\n/).forEach(handleLine);
        });
        proc.stderr.on('data', (chunk) => {
          const text = chunk.toString();
          stderr += text;
          text.split(/\r?\n/).forEach(handleLine);
        });
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code === 0) {
            const lines = stdout.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            const fileLine = [...lines].reverse().find((l) => existsSync(l));
            if (fileLine) resolve({ downloadedPath: fileLine, detectedTitle: lastTitle });
            else reject(new Error('yt-dlp завершился, но файл не найден'));
          } else {
            reject(new Error(`yt-dlp (${code}): ${stderr.slice(-600) || stdout.slice(-400)}`));
          }
        });
      });

      const meta = await probeMedia(downloadedPath);
      const stat = await fs.stat(downloadedPath);
      const entityId = uuid();
      const filename = path.basename(downloadedPath);
      const thumbName = `thumb-${entityId}.jpg`;
      await captureThumbnail(downloadedPath, Math.min(2, meta.duration / 3), path.join(destDir, thumbName)).catch(() => {});

      const cleanTitle = (detectedTitle && detectedTitle !== 'Загрузка метаданных...' ? detectedTitle : '') ||
        filename
          .replace(/^yt-\d+-[a-f0-9]+-/, '')
          .replace(/\.[^.]+$/, '')
          .replace(/_/g, ' ')
          .trim() || 'Видео по ссылке';

      const record = {
        id: entityId,
        name: cleanTitle,
        filename,
        filePath: downloadedPath,
        videoUrl: `/media/${mediaSubpath}/${encodeURIComponent(filename)}`,
        url: `/media/${mediaSubpath}/${encodeURIComponent(filename)}`,
        thumbUrl: `/media/${mediaSubpath}/${thumbName}`,
        duration: Number(meta.duration.toFixed(2)),
        width: meta.width,
        height: meta.height,
        fps: meta.fps,
        hasAudio: meta.hasAudio,
        sizeBytes: stat.size,
        sourceUrl: safeUrl,
        createdAt: new Date().toISOString(),
      };

      await updateDb((d) => {
        if (target === 'bg-video') {
          d.bgVideos = d.bgVideos || [];
          d.bgVideos.unshift(record);
        } else if (target === 'reaction-video') {
          d.reactionVideos = d.reactionVideos || [];
          d.reactionVideos.unshift(record);
        } else {
          d.projects.unshift(record);
        }
        const t = d.downloadJobs?.find((j) => j.id === jobId);
        if (t) {
          t.status = 'ready';
          t.progress = 100;
          t.title = cleanTitle;
          t.projectId = entityId;
        }
      });
    } catch (err) {
      await updateDb((d) => {
        const t = d.downloadJobs?.find((j) => j.id === jobId);
        if (t) {
          t.status = 'error';
          t.error = err.message;
        }
      });
    }
  })();

  return job;
}
