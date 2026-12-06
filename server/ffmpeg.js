import { spawn } from 'node:child_process';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

const resolveUnpacked = (binPath) =>
  binPath && binPath.includes('app.asar') && !binPath.includes('app.asar.unpacked')
    ? binPath.replace('app.asar', 'app.asar.unpacked')
    : binPath;

export const FFMPEG_BIN = resolveUnpacked(ffmpegPath);
export const FFPROBE_BIN = resolveUnpacked(ffprobeStatic.path);

export function runCommand(bin, args, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { cwd, windowsHide: true });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(bin)} exited with code ${code}:\n${stderr.slice(-1500)}`));
    });
  });
}

export function runFfmpeg(args, { cwd, durationSec = 0, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(FFMPEG_BIN, args, { cwd, windowsHide: true });
    let stderr = '';
    let lastPct = -1;
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 16000) stderr = stderr.slice(-8000);
      if (onProgress && durationSec > 0) {
        const matches = [...text.matchAll(/time=(\d{2}):(\d{2}):(\d{2}\.\d+)/g)];
        if (matches.length > 0) {
          const last = matches[matches.length - 1];
          const sec = Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]);
          const pct = Math.min(99, Math.max(1, Math.round((sec / durationSec) * 100)));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        }
      }
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) {
        if (onProgress) onProgress(100);
        resolve({ stderr });
      } else {
        reject(new Error(`FFmpeg exited with code ${code}:\n${stderr.slice(-2000)}`));
      }
    });
  });
}

export async function probeMedia(filePath) {
  const { stdout } = await runCommand(FFPROBE_BIN, [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);
  const data = JSON.parse(stdout);
  const videoStream = data.streams?.find((s) => s.codec_type === 'video');
  const audioStream = data.streams?.find((s) => s.codec_type === 'audio');
  const duration = Number(data.format?.duration || videoStream?.duration || 0);
  let fps = 30;
  if (videoStream?.r_frame_rate && videoStream.r_frame_rate.includes('/')) {
    const [num, den] = videoStream.r_frame_rate.split('/').map(Number);
    if (den > 0 && num > 0) fps = Math.round((num / den) * 100) / 100;
  }
  return {
    duration,
    width: videoStream?.width || 1920,
    height: videoStream?.height || 1080,
    fps,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    sizeBytes: Number(data.format?.size || 0),
    formatName: data.format?.format_name || '',
  };
}

export async function detectSilences(filePath, { noiseDb = -32, minDuration = 0.45 } = {}) {
  const { stderr } = await runCommand(FFMPEG_BIN, [
    '-i', filePath,
    '-vn',
    '-af', `silencedetect=noise=${noiseDb}dB:d=${minDuration}`,
    '-f', 'null',
    '-',
  ]);
  const silences = [];
  let currentStart = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([\d.]+)/);
    if (startMatch) currentStart = Number(startMatch[1]);
    const endMatch = line.match(/silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/);
    if (endMatch) {
      const end = Number(endMatch[1]);
      const dur = Number(endMatch[2]);
      silences.push({
        start: currentStart ?? Math.max(0, end - dur),
        end,
        duration: dur,
      });
      currentStart = null;
    }
  }
  return silences;
}

export async function analyzeAudioEnergy(filePath, durationSec) {
  // Reliable single-pass ebur128 momentary loudness sampling
  const ebur = await runCommand(FFMPEG_BIN, [
    '-i', filePath,
    '-vn',
    '-af', 'ebur128=peak=true',
    '-f', 'null',
    '-',
  ]).catch(() => ({ stderr: '' }));

  const points = [];
  for (const line of ebur.stderr.split(/\r?\n/)) {
    const m = line.match(/t:\s*([\d.]+).*?\bM:\s*(-?[\d.]+)/);
    if (m) {
      const t = Number(m[1]);
      const momentaryLufs = Number(m[2]);
      if (Number.isFinite(t) && Number.isFinite(momentaryLufs)) {
        points.push({ t, lufs: momentaryLufs });
      }
    }
  }

  if (points.length === 0 && durationSec > 0) {
    return [];
  }
  return points;
}

export async function extractAudioSnippet(filePath, startSec, durationSec, outPath, bitRate = '64k') {
  await runFfmpeg([
    '-y',
    '-ss', String(Math.max(0, startSec)),
    '-i', filePath,
    '-t', String(Math.max(1, durationSec)),
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-c:a', 'libmp3lame',
    '-b:a', bitRate,
    outPath,
  ]);
  return outPath;
}

export async function captureThumbnail(filePath, timeSec, outPath) {
  await runFfmpeg([
    '-y',
    '-ss', String(Math.max(0, timeSec)),
    '-i', filePath,
    '-frames:v', '1',
    '-vf', 'scale=360:-2',
    '-q:v', '4',
    outPath,
  ]);
  return outPath;
}
