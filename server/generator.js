import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { v4 as uuid } from 'uuid';
import { FFMPEG_BIN, captureThumbnail, probeMedia } from './ffmpeg.js';
import { BG_VIDEOS_DIR, TEMP_DIR, updateDb } from './store.js';

const WIDTH = 1080;
const HEIGHT = 768;
const FPS = 30;
const BLACK_U32 = 0xff000000; // Little-endian RGBA (0, 0, 0, 255)

const PALETTES = {
  neon: [
    [34, 211, 238],
    [168, 85, 247],
    [244, 63, 94],
    [56, 189, 248],
    [250, 204, 21],
  ],
  fire: [
    [255, 94, 0],
    [255, 195, 0],
    [255, 0, 85],
    [255, 130, 46],
    [255, 235, 120],
  ],
  emerald: [
    [16, 185, 129],
    [52, 211, 153],
    [6, 182, 212],
    [163, 230, 53],
    [110, 231, 183],
  ],
  rainbow: [
    [255, 65, 108],
    [255, 168, 0],
    [250, 224, 60],
    [56, 239, 125],
    [0, 210, 255],
    [168, 85, 247],
  ],
};

const FONT_3X5 = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['111', '100', '100', '100', '111'],
  E: ['111', '100', '110', '100', '111'],
  L: ['100', '100', '100', '100', '111'],
  S: ['111', '100', '111', '001', '111'],
  V: ['101', '101', '101', '101', '010'],
  ':': ['000', '010', '000', '010', '000'],
  ' ': ['000', '000', '000', '000', '000'],
};

function clearBlack(u32) {
  u32.fill(BLACK_U32);
}

function blendPixel(buf, x, y, r, g, b, a) {
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || a <= 0.005) return;
  const idx = (y * WIDTH + x) * 4;
  if (a >= 0.995) {
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = 255;
    return;
  }
  const inv = 1 - a;
  buf[idx] = Math.min(255, Math.round(buf[idx] * inv + r * a));
  buf[idx + 1] = Math.min(255, Math.round(buf[idx + 1] * inv + g * a));
  buf[idx + 2] = Math.min(255, Math.round(buf[idx + 2] * inv + b * a));
}

function drawCircleSDF(buf, cx, cy, radius, r, g, b, alpha = 1) {
  const x0 = Math.max(0, Math.floor(cx - radius - 1.5));
  const x1 = Math.min(WIDTH - 1, Math.ceil(cx + radius + 1.5));
  const y0 = Math.max(0, Math.floor(cy - radius - 1.5));
  const y1 = Math.min(HEIGHT - 1, Math.ceil(cy + radius + 1.5));
  const maxD = radius + 1.2;
  const maxD2 = maxD * maxD;

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowOff = y * WIDTH * 4;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 <= maxD2) {
        const d = Math.sqrt(d2);
        const edge = d <= radius - 0.6 ? 1 : Math.max(0, Math.min(1, radius + 0.6 - d));
        const a = edge * alpha;
        const idx = rowOff + x * 4;
        if (a >= 0.99) {
          buf[idx] = r;
          buf[idx + 1] = g;
          buf[idx + 2] = b;
        } else {
          const inv = 1 - a;
          buf[idx] = Math.min(255, Math.round(buf[idx] * inv + r * a));
          buf[idx + 1] = Math.min(255, Math.round(buf[idx + 1] * inv + g * a));
          buf[idx + 2] = Math.min(255, Math.round(buf[idx + 2] * inv + b * a));
        }
      }
    }
  }
}

function drawLineAA(buf, x0, y0, x1, y1, thickness, r, g, b, alpha = 1) {
  const halfT = thickness / 2;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - halfT - 2));
  const maxX = Math.min(WIDTH - 1, Math.ceil(Math.max(x0, x1) + halfT + 2));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - halfT - 2));
  const maxY = Math.min(HEIGHT - 1, Math.ceil(Math.max(y0, y1) + halfT + 2));

  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy;
  if (len2 < 0.0001) return;

  for (let y = minY; y <= maxY; y++) {
    const py = y - y0;
    const rowOff = y * WIDTH * 4;
    for (let x = minX; x <= maxX; x++) {
      const px = x - x0;
      let t = (px * vx + py * vy) / len2;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const dx = px - t * vx;
      const dy = py - t * vy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d <= halfT + 1.0) {
        const edge = Math.max(0, Math.min(1, halfT + 0.8 - d));
        const a = edge * alpha;
        const idx = rowOff + x * 4;
        const inv = 1 - a;
        buf[idx] = Math.min(255, Math.round(buf[idx] * inv + r * a));
        buf[idx + 1] = Math.min(255, Math.round(buf[idx + 1] * inv + g * a));
        buf[idx + 2] = Math.min(255, Math.round(buf[idx + 2] * inv + b * a));
      }
    }
  }
}

function normalizeAngle(a) {
  const twoPi = Math.PI * 2;
  return ((a % twoPi) + twoPi) % twoPi;
}

function angleInGap(angle, gapCenter, gapHalf) {
  const diff = Math.abs(normalizeAngle(angle - gapCenter + Math.PI) - Math.PI);
  return diff < gapHalf;
}

function drawRingAA(buf, cx, cy, radius, thickness, gapCenter, gapHalf, r, g, b, alpha = 1) {
  const halfT = thickness / 2;
  const outer = radius + halfT + 1.5;
  const inner = Math.max(0, radius - halfT - 1.5);
  const x0 = Math.max(0, Math.floor(cx - outer));
  const x1 = Math.min(WIDTH - 1, Math.ceil(cx + outer));
  const y0 = Math.max(0, Math.floor(cy - outer));
  const y1 = Math.min(HEIGHT - 1, Math.ceil(cy + outer));
  const outer2 = outer * outer;
  const inner2 = inner * inner;

  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const dy2 = dy * dy;
    const rowOff = y * WIDTH * 4;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      const d2 = dx * dx + dy2;
      if (d2 >= inner2 && d2 <= outer2) {
        const d = Math.sqrt(d2);
        const distFromRing = Math.abs(d - radius);
        if (distFromRing <= halfT + 0.9) {
          if (gapHalf > 0) {
            const ang = Math.atan2(dy, dx);
            if (angleInGap(ang, gapCenter, gapHalf)) continue;
          }
          const edge = Math.max(0, Math.min(1, halfT + 0.8 - distFromRing));
          const a = edge * alpha;
          const idx = rowOff + x * 4;
          const inv = 1 - a;
          buf[idx] = Math.min(255, Math.round(buf[idx] * inv + r * a));
          buf[idx + 1] = Math.min(255, Math.round(buf[idx + 1] * inv + g * a));
          buf[idx + 2] = Math.min(255, Math.round(buf[idx + 2] * inv + b * a));
        }
      }
    }
  }
}

function drawRect(buf, rx, ry, rw, rh, r, g, b, alpha = 1) {
  const x0 = Math.max(0, Math.floor(rx));
  const x1 = Math.min(WIDTH - 1, Math.ceil(rx + rw));
  const y0 = Math.max(0, Math.floor(ry));
  const y1 = Math.min(HEIGHT - 1, Math.ceil(ry + rh));
  for (let y = y0; y <= y1; y++) {
    const rowOff = y * WIDTH * 4;
    for (let x = x0; x <= x1; x++) {
      const idx = rowOff + x * 4;
      if (alpha >= 0.99) {
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
      } else {
        const inv = 1 - alpha;
        buf[idx] = Math.min(255, Math.round(buf[idx] * inv + r * alpha));
        buf[idx + 1] = Math.min(255, Math.round(buf[idx + 1] * inv + g * alpha));
        buf[idx + 2] = Math.min(255, Math.round(buf[idx + 2] * inv + b * alpha));
      }
    }
  }
}

function drawCounterBox(buf, text, cx, topY, borderCol) {
  const boxW = Math.max(150, text.length * 20 + 36);
  const boxH = 54;
  const x0 = Math.round(cx - boxW / 2);
  drawRect(buf, x0 - 2, topY - 2, boxW + 4, boxH + 4, borderCol[0], borderCol[1], borderCol[2], 0.95);
  drawRect(buf, x0, topY, boxW, boxH, 8, 14, 18, 0.96);
  const scale = 5;
  const textW = text.length * 4 * scale - scale;
  let curX = Math.round(cx - textW / 2);
  const startY = topY + Math.round((boxH - 5 * scale) / 2);
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_3X5[ch] || FONT_3X5[' '];
    for (let gy = 0; gy < 5; gy++) {
      for (let gx = 0; gx < 3; gx++) {
        if (glyph[gy][gx] === '1') {
          drawRect(buf, curX + gx * scale, startY + gy * scale, scale - 1, scale - 1, 255, 255, 255, 1);
        }
      }
    }
    curX += 4 * scale;
  }
}

function drawGear(buf, cx, cy, r, teeth, rot, col) {
  drawCircleSDF(buf, cx, cy, r * 0.72, col[0], col[1], col[2], 0.95);
  for (let i = 0; i < teeth; i++) {
    const ang = rot + (Math.PI * 2 * i) / teeth;
    const tx = cx + Math.cos(ang) * (r * 0.85);
    const ty = cy + Math.sin(ang) * (r * 0.85);
    drawCircleSDF(buf, tx, ty, r * 0.22, col[0], col[1], col[2], 0.95);
  }
  drawCircleSDF(buf, cx, cy, r * 0.28, 18, 22, 32, 1);
}

function addSynthPop(audioSamples, timeSec, freq, amp = 0.22, durSec = 0.055, sampleRate = 44100) {
  const startIdx = Math.floor(timeSec * sampleRate);
  const len = Math.floor(durSec * sampleRate);
  for (let i = 0; i < len && startIdx + i < audioSamples.length; i++) {
    const env = Math.exp(-i / (len * 0.26));
    audioSamples[startIdx + i] += Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp * env;
  }
}

function writeWav(filePath, samples, sampleRate = 44100) {
  const numSamples = samples.length;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-0.98, Math.min(0.98, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return fs.writeFile(filePath, buf);
}

function spawnRingShatterParticles(particles, cx, cy, radius, gapAngle, gapHalf, color) {
  const count = 64;
  for (let i = 0; i < count; i++) {
    const ang = (Math.PI * 2 * i) / count;
    if (gapHalf > 0 && angleInGap(ang, gapAngle, gapHalf)) continue;
    const px = cx + Math.cos(ang) * radius;
    const py = cy + Math.sin(ang) * radius;
    const spd = 60 + Math.random() * 200;
    particles.push({
      x: px,
      y: py,
      vx: Math.cos(ang) * spd + (Math.random() - 0.5) * 80,
      vy: Math.sin(ang) * spd + (Math.random() - 0.5) * 80,
      life: 0.45 + Math.random() * 0.35,
      maxLife: 0.8,
      r: 2.5 + Math.random() * 2,
      color,
    });
  }
}

function spawnBurst(particles, x, y, color, count = 18) {
  for (let i = 0; i < count; i++) {
    const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.3;
    const spd = 160 + Math.random() * 320;
    particles.push({
      x,
      y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      life: 0.4 + Math.random() * 0.25,
      maxLife: 0.65,
      r: 3.2,
      color,
    });
  }
}

function buildSpiralRings(level, palette, count = 14, seedOffset = 0) {
  const rings = [];
  const dirSign = Math.random() > 0.5 ? 1 : -1;
  for (let i = 0; i < count; i++) {
    rings.push({
      radius: 54 + i * 21,
      thickness: 3.0,
      gapAngle: normalizeAngle(seedOffset + i * (0.42 + Math.random() * 0.25) + level * 0.6),
      gapHalf: 0.42 - Math.min(0.18, i * 0.008),
      rotSpeed: dirSign * (i % 2 === 0 ? 1 : 0.85) * (1.2 + i * 0.08 + level * 0.1) * (0.9 + Math.random() * 0.2),
      color: palette === PALETTES.neon ? [34, 211, 238] : palette[(i + Math.floor(seedOffset)) % palette.length],
      alive: true,
    });
  }
  return rings;
}

function buildMultiplyRings(level, palette, seedOffset = 0) {
  const count = 6;
  const rings = [];
  for (let i = 0; i < count; i++) {
    rings.push({
      radius: 115 + i * 38,
      thickness: 3.2,
      gapAngle: normalizeAngle(seedOffset + i * 1.1 + level + Math.random() * 0.8),
      gapHalf: 0.44,
      rotSpeed: (i % 2 === 0 ? 1 : -1) * (1.05 + i * 0.16) * (0.9 + Math.random() * 0.25),
      color: i === count - 1 ? [220, 235, 255] : palette[(i + Math.floor(seedOffset)) % palette.length],
      alive: true,
    });
  }
  return rings;
}

function buildCircleLayers(level, palette) {
  const dots = [];
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2 + 12;
  const ringRadii = [125, 160, 195, 230, 265, 300];
  for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
    const rad = ringRadii[rIdx];
    const col = palette[(level + rIdx) % palette.length];
    const count = Math.floor((2 * Math.PI * rad) / 30);
    for (let i = 0; i < count; i++) {
      const ang = (2 * Math.PI * i) / count;
      dots.push({
        x: cx + Math.cos(ang) * rad,
        y: cy + Math.sin(ang) * rad,
        r: 12,
        color: col,
        alive: true,
      });
    }
  }
  return dots;
}

function buildCrusherBalls(palette) {
  const balls = [];
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  for (let i = 0; i < 160; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = 110 + Math.random() * 210;
    const bx = cx + Math.cos(ang) * rad;
    const by = cy + Math.sin(ang) * rad;
    const colIdx = by < cy - 50 ? 0 : bx < cx ? 2 : bx > cx ? 3 : 4;
    balls.push({
      x: bx,
      y: by,
      vx: (Math.random() - 0.5) * 140,
      vy: (Math.random() - 0.5) * 140,
      r: 12.5,
      color: palette[colIdx % palette.length],
    });
  }
  return balls;
}

export async function generateSatisfyingVideo({
  style = 'spiral-rings',
  durationSec = 30,
  speed = 'medium',
  paletteKey = 'neon',
  withSound = false,
  title = '',
}) {
  const jobId = uuid();
  const safeDuration = Math.max(8, Math.min(90, Number(durationSec) || 30));
  const totalFrames = safeDuration * FPS;
  const palette = PALETTES[paletteKey] || PALETTES.neon;
  const speedMul = speed === 'chill' ? 0.78 : speed === 'fast' ? 1.4 : 1.05;

  const styleLabels = {
    'spiral-rings': '14 неоновых колец + искры',
    'multiply-rings': 'Вылетел 1 шар → появились 2',
    'web-weaver': 'Паутина струн внутри круга',
    'circle-layers': 'Разрушение цветных слоёв круга',
    'ball-crusher': 'Шестерёнки и 160 шаров',
    'wall-breaker': 'Шарик пробивает стенки → уровни',
    'pendulum-wave': 'Волна маятников + перезвон (ASMR)',
    'growing-ball': 'Шар растёт от каждого удара (TikTok)',
    'polygon-escape': 'Побег из вращающихся гексагонов',
    'laser-sweep': 'Неоновые лазеры + цепные взрывы',
  };

  const job = {
    id: jobId,
    url: `generator://${style}`,
    target: 'bg-video',
    status: 'downloading',
    progress: 1,
    title: title || `Залипалка: ${styleLabels[style] || style} (${safeDuration}с)`,
    error: '',
    projectId: '',
    createdAt: new Date().toISOString(),
  };

  await updateDb((d) => {
    d.downloadJobs = d.downloadJobs || [];
    d.downloadJobs.unshift(job);
    if (d.downloadJobs.length > 20) d.downloadJobs = d.downloadJobs.slice(0, 20);
  });

  (async () => {
    const audioWavPath = path.join(TEMP_DIR, `gen-audio-${jobId}.wav`);
    const outFilename = `gen-${style}-${Date.now()}.mp4`;
    const outPath = path.join(BG_VIDEOS_DIR, outFilename);

    try {
      const sampleRate = 44100;
      const audioSamples = withSound ? new Float32Array(safeDuration * sampleRate) : null;
      const rawOutPath = withSound ? path.join(TEMP_DIR, `gen-vid-${jobId}.mp4`) : outPath;

      const ffArgs = [
        '-y',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', `${WIDTH}x${HEIGHT}`,
        '-r', String(FPS),
        '-i', '-',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '19',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        rawOutPath,
      ];

      const ffProc = spawn(FFMPEG_BIN, ffArgs, { windowsHide: true });
      let ffStderr = '';
      ffProc.stderr.on('data', (d) => { ffStderr += d.toString(); });
      const ffDone = new Promise((resolve, reject) => {
        ffProc.on('error', reject);
        ffProc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`FFmpeg (${code}): ${ffStderr.slice(-600)}`))));
      });

      const frameBuf = Buffer.alloc(WIDTH * HEIGHT * 4);
      const frameU32 = new Uint32Array(frameBuf.buffer, frameBuf.byteOffset, frameBuf.byteLength / 4);
      const persistentBuf = Buffer.alloc(WIDTH * HEIGHT * 4);
      const persistentU32 = new Uint32Array(persistentBuf.buffer, persistentBuf.byteOffset, persistentBuf.byteLength / 4);
      clearBlack(frameU32);
      clearBlack(persistentU32);

      const cx = WIDTH / 2;
      const cy = HEIGHT / 2 + 12;
      const dt = 1 / FPS;
      const subSteps = 3;
      const subDt = dt / subSteps;

      let level = 1 + Math.floor(Math.random() * 2);
      const seedOffset = Math.random() * Math.PI * 2;
      const randAngle = () => Math.random() * Math.PI * 2;
      const particles = [];

      // 1) spiral-rings state
      let sRings = buildSpiralRings(level, palette, 14, seedOffset);
      const sAng = randAngle();
      let sBall = {
        x: cx + (Math.random() - 0.5) * 24,
        y: cy + (Math.random() - 0.5) * 24,
        vx: Math.cos(sAng) * 300 * speedMul,
        vy: Math.sin(sAng) * 300 * speedMul,
        r: 10,
      };
      const sTrail = [];

      // 2) multiply-rings state
      let mRings = buildMultiplyRings(level, palette, seedOffset);
      const mAng = randAngle();
      let mBalls = [{
        x: cx + (Math.random() - 0.5) * 24,
        y: cy - 15 + (Math.random() - 0.5) * 20,
        vx: Math.cos(mAng) * 310 * speedMul,
        vy: Math.sin(mAng) * 310 * speedMul,
        r: 9,
        color: [255, 255, 255],
        trail: [],
      }];

      // 3) web-weaver state
      const wRadius = 325;
      const wRingCol = palette[Math.floor(Math.random() * palette.length)] || [232, 121, 249];
      const wHitAng = randAngle();
      const wVelAng = randAngle();
      const wSpd = (500 + Math.random() * 110) * speedMul;
      let wBall = {
        x: cx + (Math.random() - 0.5) * 90,
        y: cy + (Math.random() - 0.5) * 90,
        vx: Math.cos(wVelAng) * wSpd,
        vy: Math.sin(wVelAng) * wSpd,
        r: 20 + Math.floor(Math.random() * 6),
        lastHitX: cx + Math.cos(wHitAng) * wRadius,
        lastHitY: cy + Math.sin(wHitAng) * wRadius,
      };
      if (style === 'web-weaver') {
        drawRingAA(persistentBuf, cx, cy, wRadius, 4.5, 0, 0, wRingCol[0], wRingCol[1], wRingCol[2], 1);
      }

      // 4) circle-layers state
      const cArenaR = 338;
      let cDots = buildCircleLayers(level, palette);
      const cAng = randAngle();
      let cBall = {
        x: cx + (Math.random() - 0.5) * 30,
        y: cy + (Math.random() - 0.5) * 30,
        vx: Math.cos(cAng) * 440 * speedMul,
        vy: Math.sin(cAng) * 440 * speedMul,
        r: 16,
        colorIdx: Math.floor(Math.random() * palette.length),
      };

      // 5) ball-crusher state
      const crusherR = 345;
      let crusherBalls = buildCrusherBalls(palette);
      let gearRot = Math.random() * Math.PI;

      // 6) wall-breaker state
      const wbPad = 140;
      const wbDir = Math.random() > 0.5 ? 1 : -1;
      let wbBall = {
        x: cx + (Math.random() - 0.5) * 160,
        y: 140 + Math.random() * 60,
        vx: wbDir * (330 + Math.random() * 110) * speedMul,
        vy: (120 + Math.random() * 80) * speedMul,
        r: 16,
        colorIdx: Math.floor(Math.random() * palette.length),
      };
      let wbBricks = [];
      const initWbBricks = (lvl) => {
        const arr = [];
        const cols = 7;
        const rows = 3 + (lvl % 2);
        const gap = 8;
        const bw = (WIDTH - wbPad * 2 - gap * (cols - 1)) / cols;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            arr.push({
              x: wbPad + c * (bw + gap),
              y: 360 + r * 36,
              w: bw,
              h: 28,
              color: palette[(lvl + r) % palette.length],
            });
          }
        }
        return arr;
      };
      wbBricks = initWbBricks(level);

      // 7) pendulum-wave state
      const pwCount = 14;
      const pwOriginY = 92;
      const pwTrail = [];
      const pwPrevSign = new Array(pwCount).fill(1);

      // 8) growing-ball state
      const gbArenaR = 335;
      const gbAng = randAngle();
      let gbBall = {
        x: cx + (Math.random() - 0.5) * 40,
        y: cy - 80,
        vx: Math.cos(gbAng) * 320 * speedMul,
        vy: Math.sin(gbAng) * 320 * speedMul,
        r: 18,
        bounces: 0,
        colorIdx: 0,
      };

      // 9) polygon-escape state
      const buildPolyShells = (lvl) =>
        [0, 1, 2, 3, 4].map((idx) => ({
          radius: 135 + idx * 54,
          sides: idx % 2 === 0 ? 6 : 8,
          angle: idx * 0.45,
          rotSpeed: (idx % 2 === 0 ? 1 : -1) * (0.75 + idx * 0.14) * speedMul,
          gapSide: idx % 6,
          alive: true,
          color: palette[(lvl + idx) % palette.length],
        }));
      let polyShells = buildPolyShells(level);
      const peAng = randAngle();
      let peBall = {
        x: cx,
        y: cy - 20,
        vx: Math.cos(peAng) * 340 * speedMul,
        vy: Math.sin(peAng) * 340 * speedMul,
        r: 15,
        colorIdx: 0,
      };

      // 10) laser-sweep state
      const lsArenaR = 332;
      let lsAngles = [0, (Math.PI * 2) / 3, (Math.PI * 4) / 3];
      const buildLaserTargets = (lvl) => {
        const list = [];
        const rings = [120, 210, 290];
        rings.forEach((rad, rIdx) => {
          const count = 8 + rIdx * 4;
          for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2 + rIdx * 0.25;
            list.push({
              x: cx + Math.cos(a) * rad,
              y: cy + Math.sin(a) * rad,
              r: 11 - rIdx,
              hitCooldown: 0,
              pulse: 0,
              color: palette[(lvl + rIdx + i) % palette.length],
            });
          }
        });
        return list;
      };
      let lsTargets = buildLaserTargets(level);
      let lsScore = 0;

      for (let f = 0; f < totalFrames; f++) {
        const simTime = f / FPS;

        if (style === 'web-weaver') {
          persistentBuf.copy(frameBuf);
        } else {
          clearBlack(frameU32);
        }

        if (style === 'spiral-rings') {
          for (let s = 0; s < subSteps; s++) {
            for (const rg of sRings) {
              rg.gapAngle = normalizeAngle(rg.gapAngle + rg.rotSpeed * subDt);
            }
            sBall.vy += 420 * speedMul * subDt;
            sBall.x += sBall.vx * subDt;
            sBall.y += sBall.vy * subDt;

            const dx = sBall.x - cx;
            const dy = sBall.y - cy;
            const dist = Math.hypot(dx, dy);
            const ang = Math.atan2(dy, dx);

            const activeRing = sRings.find((r) => r.alive);
            if (activeRing) {
              const hitR = activeRing.radius - activeRing.thickness / 2 - sBall.r;
              if (dist >= hitR) {
                if (angleInGap(ang, activeRing.gapAngle, activeRing.gapHalf)) {
                  if (dist >= activeRing.radius + 2) {
                    activeRing.alive = false;
                    level += 1;
                    spawnRingShatterParticles(particles, cx, cy, activeRing.radius, activeRing.gapAngle, activeRing.gapHalf, activeRing.color);
                    if (audioSamples) addSynthPop(audioSamples, simTime, 520 + level * 24, 0.25, 0.08);
                    if (!sRings.some((r) => r.alive)) {
                      sBall.x = cx;
                      sBall.y = cy;
                      sBall.vx = (Math.random() > 0.5 ? 1 : -1) * 280 * speedMul;
                      sBall.vy = -220 * speedMul;
                      sTrail.length = 0;
                      sRings = buildSpiralRings(level, palette, 14);
                    }
                  }
                } else {
                  const nx = dx / Math.max(1, dist);
                  const ny = dy / Math.max(1, dist);
                  const dot = sBall.vx * nx + sBall.vy * ny;
                  if (dot > 0) {
                    sBall.vx -= 2 * dot * nx - (-ny * 35 * speedMul);
                    sBall.vy -= 2 * dot * ny - (nx * 35 * speedMul);
                    const spd = Math.hypot(sBall.vx, sBall.vy);
                    const targetSpd = Math.min(620 * speedMul, Math.max(300 * speedMul, spd));
                    sBall.vx *= targetSpd / Math.max(1, spd);
                    sBall.vy *= targetSpd / Math.max(1, spd);
                    sBall.x = cx + nx * (hitR - 1);
                    sBall.y = cy + ny * (hitR - 1);
                    if (audioSamples) addSynthPop(audioSamples, simTime, 340 + level * 14, 0.14);
                  }
                }
              }
            }
          }

          sTrail.push([sBall.x, sBall.y]);
          if (sTrail.length > 26) sTrail.shift();

          for (const rg of sRings) {
            if (!rg.alive) continue;
            drawRingAA(frameBuf, cx, cy, rg.radius, rg.thickness, rg.gapAngle, rg.gapHalf, rg.color[0], rg.color[1], rg.color[2], 0.92);
          }
          // Polyline tail
          for (let t = 1; t < sTrail.length; t++) {
            const a = t / sTrail.length;
            drawLineAA(frameBuf, sTrail[t - 1][0], sTrail[t - 1][1], sTrail[t][0], sTrail[t][1], 4 * a, 250, 204, 21, a * 0.9);
          }
          drawCircleSDF(frameBuf, sBall.x, sBall.y, sBall.r + 5, 34, 211, 238, 0.35);
          drawCircleSDF(frameBuf, sBall.x, sBall.y, sBall.r, 255, 255, 255, 1);
        } else if (style === 'multiply-rings') {
          for (let s = 0; s < subSteps; s++) {
            for (const rg of mRings) {
              rg.gapAngle = normalizeAngle(rg.gapAngle + rg.rotSpeed * subDt);
            }
            const nextSpawn = [];
            for (let bIdx = mBalls.length - 1; bIdx >= 0; bIdx--) {
              const b = mBalls[bIdx];
              b.vy += 380 * speedMul * subDt;
              b.x += b.vx * subDt;
              b.y += b.vy * subDt;

              const dx = b.x - cx;
              const dy = b.y - cy;
              const dist = Math.hypot(dx, dy);
              const ang = Math.atan2(dy, dx);

              // Check active inner ring or outer ring
              const activeRing = mRings.find((r) => r.alive) || mRings[mRings.length - 1];
              const hitR = activeRing.radius - activeRing.thickness / 2 - b.r;
              if (dist >= hitR) {
                if (angleInGap(ang, activeRing.gapAngle, activeRing.gapHalf)) {
                  if (dist >= activeRing.radius + 4) {
                    if (activeRing.alive && mRings.indexOf(activeRing) < mRings.length - 1) {
                      activeRing.alive = false;
                      spawnRingShatterParticles(particles, cx, cy, activeRing.radius, activeRing.gapAngle, activeRing.gapHalf, activeRing.color);
                    }
                    // Escaped! Respawn 2 balls inside if under cap (max 28 balls)
                    if (mBalls.length + nextSpawn.length < 28) {
                      for (let k = 0; k < 2; k++) {
                        nextSpawn.push({
                          x: cx + (Math.random() - 0.5) * 30,
                          y: cy - 15 + (Math.random() - 0.5) * 20,
                          vx: (Math.random() > 0.5 ? 1 : -1) * (200 + Math.random() * 140) * speedMul,
                          vy: -(160 + Math.random() * 140) * speedMul,
                          r: 8.5,
                          color: palette[(mBalls.length + k) % palette.length],
                          trail: [],
                        });
                      }
                      mBalls.splice(bIdx, 1);
                      if (audioSamples) addSynthPop(audioSamples, simTime, 620 + mBalls.length * 18, 0.22);
                    } else {
                      // Reset cycle cleanly when cap hit
                      level += 1;
                      mRings = buildMultiplyRings(level, palette);
                      mBalls = [{ x: cx, y: cy - 15, vx: 260 * speedMul, vy: -220 * speedMul, r: 9, color: [255, 255, 255], trail: [] }];
                      nextSpawn.length = 0;
                      break;
                    }
                  }
                } else {
                  const nx = dx / Math.max(1, dist);
                  const ny = dy / Math.max(1, dist);
                  const dot = b.vx * nx + b.vy * ny;
                  if (dot > 0) {
                    b.vx -= 2 * dot * nx - (-ny * 20);
                    b.vy -= 2 * dot * ny - (nx * 20);
                    b.x = cx + nx * (hitR - 1);
                    b.y = cy + ny * (hitR - 1);
                  }
                }
              }
            }
            if (nextSpawn.length > 0) mBalls.push(...nextSpawn);
          }

          for (const rg of mRings) {
            if (!rg.alive) continue;
            drawRingAA(frameBuf, cx, cy, rg.radius, rg.thickness, rg.gapAngle, rg.gapHalf, rg.color[0], rg.color[1], rg.color[2], 0.95);
          }
          for (const b of mBalls) {
            b.trail.push([b.x, b.y]);
            if (b.trail.length > 10) b.trail.shift();
            for (let t = 1; t < b.trail.length; t++) {
              drawLineAA(frameBuf, b.trail[t - 1][0], b.trail[t - 1][1], b.trail[t][0], b.trail[t][1], 3, b.color[0], b.color[1], b.color[2], (t / b.trail.length) * 0.6);
            }
            drawCircleSDF(frameBuf, b.x, b.y, b.r, b.color[0], b.color[1], b.color[2], 1);
          }
          drawCounterBox(frameBuf, `BALLS: ${String(mBalls.length).padStart(2, '0')}`, cx, 22, [34, 197, 94]);
        } else if (style === 'web-weaver') {
          for (let s = 0; s < subSteps; s++) {
            wBall.vy += 320 * speedMul * subDt;
            wBall.x += wBall.vx * subDt;
            wBall.y += wBall.vy * subDt;
            const dx = wBall.x - cx;
            const dy = wBall.y - cy;
            const dist = Math.hypot(dx, dy);
            const maxD = wRadius - wBall.r - 3;
            if (dist >= maxD) {
              const nx = dx / Math.max(1, dist);
              const ny = dy / Math.max(1, dist);
              const dot = wBall.vx * nx + wBall.vy * ny;
              if (dot > 0) {
                wBall.vx = (wBall.vx - 2 * dot * nx) * 1.008;
                wBall.vy = (wBall.vy - 2 * dot * ny) * 1.008;
                const spd = Math.hypot(wBall.vx, wBall.vy);
                const maxSpd = 850 * speedMul;
                if (spd > maxSpd) {
                  wBall.vx *= maxSpd / spd;
                  wBall.vy *= maxSpd / spd;
                }
                const hitX = cx + nx * (wRadius - 3);
                const hitY = cy + ny * (wRadius - 3);
                // Permanently weave chord onto persistentBuf!
                const chordCol = palette[level % palette.length];
                drawLineAA(persistentBuf, wBall.lastHitX, wBall.lastHitY, hitX, hitY, 1.8, chordCol[0], chordCol[1], chordCol[2], 0.85);
                wBall.lastHitX = hitX;
                wBall.lastHitY = hitY;
                wBall.x = cx + nx * (maxD - 1);
                wBall.y = cy + ny * (maxD - 1);
                wBall.r = Math.min(wRadius * 0.55, wBall.r + 1.8);
                level += 1;
                if (audioSamples) addSynthPop(audioSamples, simTime, 280 + (level % 30) * 18, 0.16);
              }
            }
          }
          // Draw live elastic line from lastHit to ball center + ball
          drawLineAA(frameBuf, wBall.lastHitX, wBall.lastHitY, wBall.x, wBall.y, 2.0, wRingCol[0], wRingCol[1], wRingCol[2], 0.9);
          drawCircleSDF(frameBuf, wBall.x, wBall.y, wBall.r + 6, wRingCol[0], wRingCol[1], wRingCol[2], 0.3);
          drawCircleSDF(frameBuf, wBall.x, wBall.y, wBall.r, wRingCol[0], wRingCol[1], wRingCol[2], 1);
        } else if (style === 'circle-layers') {
          for (let s = 0; s < subSteps; s++) {
            cBall.vy += 420 * speedMul * subDt;
            cBall.x += cBall.vx * subDt;
            cBall.y += cBall.vy * subDt;

            // Outer arena bounce
            const adx = cBall.x - cx;
            const ady = cBall.y - cy;
            const adist = Math.hypot(adx, ady);
            const maxAD = cArenaR - cBall.r - 4;
            if (adist >= maxAD) {
              const nx = adx / Math.max(1, adist);
              const ny = ady / Math.max(1, adist);
              const dot = cBall.vx * nx + cBall.vy * ny;
              if (dot > 0) {
                cBall.vx -= 2 * dot * nx;
                cBall.vy -= 2 * dot * ny;
                cBall.x = cx + nx * (maxAD - 1);
                cBall.y = cy + ny * (maxAD - 1);
              }
            }

            // Dot collisions
            for (const d of cDots) {
              if (!d.alive) continue;
              const dx = cBall.x - d.x;
              const dy = cBall.y - d.y;
              const minD = cBall.r + d.r;
              if (dx * dx + dy * dy <= minD * minD) {
                d.alive = false;
                const dist = Math.max(1, Math.hypot(dx, dy));
                const nx = dx / dist;
                const ny = dy / dist;
                const dot = cBall.vx * nx + cBall.vy * ny;
                if (dot < 0) {
                  cBall.vx -= 2 * dot * nx;
                  cBall.vy -= 2 * dot * ny;
                }
                cBall.colorIdx = (cBall.colorIdx + 1) % palette.length;
                spawnBurst(particles, d.x, d.y, d.color, 8);
                if (audioSamples) addSynthPop(audioSamples, simTime, 420 + (cDots.filter((x) => !x.alive).length % 25) * 20, 0.16);
                break;
              }
            }

            if (!cDots.some((d) => d.alive)) {
              level += 1;
              cDots = buildCircleLayers(level, palette);
              cBall.x = cx;
              cBall.y = cy;
            }
          }

          drawRingAA(frameBuf, cx, cy, cArenaR, 5, 0, 0, 220, 235, 255, 0.9);
          for (const d of cDots) {
            if (!d.alive) continue;
            drawCircleSDF(frameBuf, d.x, d.y, d.r, d.color[0], d.color[1], d.color[2], 0.98);
          }
          const bc = palette[cBall.colorIdx];
          drawCircleSDF(frameBuf, cBall.x, cBall.y, cBall.r + 5, bc[0], bc[1], bc[2], 0.35);
          drawCircleSDF(frameBuf, cBall.x, cBall.y, cBall.r, 255, 255, 255, 1);
          drawCounterBox(frameBuf, `LVL ${String(level).padStart(2, '0')}`, 115, 22, bc);
        } else if (style === 'ball-crusher') {
          gearRot += 3.2 * speedMul * dt;
          const g1x = cx - 74;
          const g2x = cx + 74;
          const gy = cy + 35;
          const gearR = 68;

          for (let s = 0; s < subSteps; s++) {
            for (const b of crusherBalls) {
              b.vy += 460 * speedMul * subDt;
              b.x += b.vx * subDt;
              b.y += b.vy * subDt;

              // Outer circular drum
              const dx = b.x - cx;
              const dy = b.y - cy;
              const dist = Math.hypot(dx, dy);
              const maxD = crusherR - b.r - 4;
              if (dist >= maxD) {
                const nx = dx / Math.max(1, dist);
                const ny = dy / Math.max(1, dist);
                const dot = b.vx * nx + b.vy * ny;
                if (dot > 0) {
                  b.vx = (b.vx - 2 * dot * nx) * 0.85;
                  b.vy = (b.vy - 2 * dot * ny) * 0.85;
                }
                b.x = cx + nx * (maxD - 1);
                b.y = cy + ny * (maxD - 1);
                // Rotating drum paddle lifts bottom balls back up along the rim
                if (ny > 0.35) {
                  b.vx += -ny * (nx >= 0 ? -1 : 1) * 320 * speedMul * subDt * 18;
                  b.vy -= 260 * speedMul * subDt * 18;
                }
              }

              // Spin gears kick balls upward/outward when near center
              for (const [gx, dir] of [[g1x, 1], [g2x, -1]]) {
                const gdx = b.x - gx;
                const gdy = b.y - gy;
                const gd = Math.hypot(gdx, gdy);
                if (gd < gearR + b.r) {
                  const nx = gdx / Math.max(1, gd);
                  const ny = gdy / Math.max(1, gd);
                  b.x = gx + nx * (gearR + b.r + 1);
                  b.y = gy + ny * (gearR + b.r + 1);
                  // Counter-rotating gears shoot balls upward into the top chamber
                  b.vx = nx * 220 + -ny * dir * 420 * speedMul;
                  b.vy = ny * 220 + nx * dir * 420 * speedMul - 240;
                }
              }
            }

            // Simple fast ball-ball separation
            for (let i = 0; i < crusherBalls.length; i++) {
              const a = crusherBalls[i];
              for (let j = i + 1; j < crusherBalls.length; j++) {
                const b = crusherBalls[j];
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const minD = a.r + b.r;
                const d2 = dx * dx + dy * dy;
                if (d2 > 0.01 && d2 < minD * minD) {
                  const d = Math.sqrt(d2);
                  const overlap = (minD - d) * 0.5;
                  const nx = dx / d;
                  const ny = dy / d;
                  a.x -= nx * overlap;
                  a.y -= ny * overlap;
                  b.x += nx * overlap;
                  b.y += ny * overlap;
                }
              }
            }
          }

          drawRingAA(frameBuf, cx, cy, crusherR, 6, 0, 0, 160, 175, 200, 0.9);
          for (const b of crusherBalls) {
            drawCircleSDF(frameBuf, b.x, b.y, b.r, b.color[0], b.color[1], b.color[2], 1);
          }
          drawGear(frameBuf, g1x, gy, gearR, 10, gearRot, [185, 195, 215]);
          drawGear(frameBuf, g2x, gy, gearR, 10, -gearRot + 0.3, [185, 195, 215]);
        } else if (style === 'wall-breaker') {
          // wall-breaker (crisp pure black TikTok style)
          for (let s = 0; s < subSteps; s++) {
            wbBall.vy += 580 * speedMul * subDt;
            wbBall.x += wbBall.vx * subDt;
            wbBall.y += wbBall.vy * subDt;

            if (wbBall.x - wbBall.r < wbPad) { wbBall.x = wbPad + wbBall.r; wbBall.vx = Math.abs(wbBall.vx); }
            if (wbBall.x + wbBall.r > WIDTH - wbPad) { wbBall.x = WIDTH - wbPad - wbBall.r; wbBall.vx = -Math.abs(wbBall.vx); }
            if (wbBall.y - wbBall.r < 50) { wbBall.y = 50 + wbBall.r; wbBall.vy = Math.abs(wbBall.vy); }

            for (let i = wbBricks.length - 1; i >= 0; i--) {
              const b = wbBricks[i];
              const clX = Math.max(b.x, Math.min(wbBall.x, b.x + b.w));
              const clY = Math.max(b.y, Math.min(wbBall.y, b.y + b.h));
              const dx = wbBall.x - clX;
              const dy = wbBall.y - clY;
              if (dx * dx + dy * dy <= wbBall.r * wbBall.r) {
                if (Math.abs(dx) > Math.abs(dy)) wbBall.vx = -wbBall.vx;
                else wbBall.vy = -wbBall.vy;
                spawnBurst(particles, b.x + b.w / 2, b.y + b.h / 2, b.color, 10);
                wbBricks.splice(i, 1);
                wbBall.colorIdx = (wbBall.colorIdx + 1) % palette.length;
                if (audioSamples) addSynthPop(audioSamples, simTime, 520, 0.22);
                break;
              }
            }

            if (wbBricks.length > 0 && wbBall.y + wbBall.r > HEIGHT - 50) {
              wbBall.y = HEIGHT - 50 - wbBall.r;
              wbBall.vy = -Math.max(460 * speedMul, Math.abs(wbBall.vy));
            } else if (wbBricks.length === 0 && wbBall.y - wbBall.r > HEIGHT - 40) {
              level += 1;
              wbBall.y = 140;
              wbBricks = initWbBricks(level);
            }
          }

          const wc = palette[level % palette.length];
          drawRect(frameBuf, wbPad - 4, 46, 4, HEIGHT - 92, wc[0], wc[1], wc[2], 0.85);
          drawRect(frameBuf, WIDTH - wbPad, 46, 4, HEIGHT - 92, wc[0], wc[1], wc[2], 0.85);
          drawRect(frameBuf, wbPad - 4, 46, WIDTH - wbPad * 2 + 8, 4, wc[0], wc[1], wc[2], 0.85);
          if (wbBricks.length > 0) drawRect(frameBuf, wbPad - 4, HEIGHT - 50, WIDTH - wbPad * 2 + 8, 4, wc[0], wc[1], wc[2], 0.55);
          for (const b of wbBricks) drawRect(frameBuf, b.x, b.y, b.w, b.h, b.color[0], b.color[1], b.color[2], 1);
          const bc = palette[wbBall.colorIdx];
          drawCircleSDF(frameBuf, wbBall.x, wbBall.y, wbBall.r + 6, bc[0], bc[1], bc[2], 0.35);
          drawCircleSDF(frameBuf, wbBall.x, wbBall.y, wbBall.r, 255, 255, 255, 1);
          drawCounterBox(frameBuf, `LVL ${String(level).padStart(2, '0')}`, 115, 22, bc);
        } else if (style === 'pendulum-wave') {
          const baseFreq = 1.65 * speedMul;
          const prevX = [];
          const prevY = [];
          for (let i = 0; i < pwCount; i++) {
            const len = 180 + i * 32;
            const omega = baseFreq * (1 + i * 0.085);
            const theta = 0.56 * Math.cos(omega * simTime);
            const sign = theta >= 0 ? 1 : -1;
            if (sign !== pwPrevSign[i]) {
              pwPrevSign[i] = sign;
              const c = palette[i % palette.length];
              const bx = cx + Math.sin(theta) * len;
              const by = pwOriginY + Math.cos(theta) * len;
              spawnBurst(particles, bx, by, c, 4);
              if (audioSamples && i % 2 === 0) addSynthPop(audioSamples, simTime, 300 + i * 38, 0.14);
            }
            const bx = cx + Math.sin(theta) * len;
            const by = pwOriginY + Math.cos(theta) * len;
            prevX.push(bx);
            prevY.push(by);
            const c = palette[i % palette.length];
            drawLineAA(frameBuf, cx, pwOriginY, bx, by, 1.5, c[0], c[1], c[2], 0.32);
            if (i > 0) {
              drawLineAA(frameBuf, prevX[i - 1], prevY[i - 1], bx, by, 2.2, 255, 255, 255, 0.28);
            }
          }
          pwTrail.push(prevX.map((x, idx) => ({ x, y: prevY[idx], c: palette[idx % palette.length] })));
          if (pwTrail.length > 10) pwTrail.shift();
          pwTrail.forEach((snap, tIdx) => {
            const alpha = ((tIdx + 1) / pwTrail.length) * 0.25;
            snap.forEach((pt) => drawCircleSDF(frameBuf, pt.x, pt.y, 7, pt.c[0], pt.c[1], pt.c[2], alpha));
          });
          for (let i = 0; i < pwCount; i++) {
            const c = palette[i % palette.length];
            drawCircleSDF(frameBuf, prevX[i], prevY[i], 20, c[0], c[1], c[2], 0.3);
            drawCircleSDF(frameBuf, prevX[i], prevY[i], 14, c[0], c[1], c[2], 1);
          }
          drawCircleSDF(frameBuf, cx, pwOriginY, 8, 255, 255, 255, 0.9);
        } else if (style === 'growing-ball') {
          for (let s = 0; s < subSteps; s++) {
            gbBall.vy += 450 * speedMul * subDt;
            gbBall.x += gbBall.vx * subDt;
            gbBall.y += gbBall.vy * subDt;
            const dx = gbBall.x - cx;
            const dy = gbBall.y - cy;
            const dist = Math.hypot(dx, dy);
            const maxD = gbArenaR - gbBall.r - 4;
            if (dist >= maxD) {
              const nx = dx / Math.max(1, dist);
              const ny = dy / Math.max(1, dist);
              const dot = gbBall.vx * nx + gbBall.vy * ny;
              if (dot > 0) {
                gbBall.vx = (gbBall.vx - 2 * dot * nx) * 1.028;
                gbBall.vy = (gbBall.vy - 2 * dot * ny) * 1.028;
                const spd = Math.hypot(gbBall.vx, gbBall.vy);
                const maxSpd = 980 * speedMul;
                if (spd > maxSpd) {
                  gbBall.vx *= maxSpd / spd;
                  gbBall.vy *= maxSpd / spd;
                }
                gbBall.x = cx + nx * (maxD - 1);
                gbBall.y = cy + ny * (maxD - 1);
                gbBall.r += 3.8;
                gbBall.bounces += 1;
                gbBall.colorIdx = (gbBall.colorIdx + 1) % palette.length;
                const col = palette[gbBall.colorIdx];
                spawnBurst(particles, cx + nx * gbArenaR, cy + ny * gbArenaR, col, 8);
                if (audioSamples) addSynthPop(audioSamples, simTime, 260 + (gbBall.bounces % 24) * 24, 0.18);
                if (gbBall.r >= gbArenaR * 0.68) {
                  spawnBurst(particles, cx, cy, col, 40);
                  level += 1;
                  const newA = randAngle();
                  gbBall = {
                    x: cx,
                    y: cy - 80,
                    vx: Math.cos(newA) * 340 * speedMul,
                    vy: Math.sin(newA) * 340 * speedMul,
                    r: 18,
                    bounces: 0,
                    colorIdx: level % palette.length,
                  };
                  if (audioSamples) addSynthPop(audioSamples, simTime, 880, 0.3);
                }
              }
            }
          }
          const gc = palette[gbBall.colorIdx];
          drawRingAA(frameBuf, cx, cy, gbArenaR, 7, 0, 0, gc[0], gc[1], gc[2], 0.95);
          drawCircleSDF(frameBuf, gbBall.x, gbBall.y, gbBall.r + 10, gc[0], gc[1], gc[2], 0.28);
          drawCircleSDF(frameBuf, gbBall.x, gbBall.y, gbBall.r, gc[0], gc[1], gc[2], 0.98);
          drawCircleSDF(frameBuf, gbBall.x, gbBall.y, Math.max(4, gbBall.r * 0.45), 255, 255, 255, 0.35);
          drawCounterBox(frameBuf, `LVL ${String(level).padStart(2, '0')} R:${Math.round(gbBall.r)}`, 115, 22, gc);
        } else if (style === 'polygon-escape') {
          for (let s = 0; s < subSteps; s++) {
            for (const sh of polyShells) sh.angle = normalizeAngle(sh.angle + sh.rotSpeed * subDt);
            peBall.vy += 390 * speedMul * subDt;
            peBall.x += peBall.vx * subDt;
            peBall.y += peBall.vy * subDt;

            for (const sh of polyShells) {
              if (!sh.alive) continue;
              const dx = peBall.x - cx;
              const dy = peBall.y - cy;
              const dist = Math.hypot(dx, dy);
              if (Math.abs(dist - sh.radius) <= peBall.r + 5) {
                const ang = normalizeAngle(Math.atan2(dy, dx));
                const gapCenter = normalizeAngle(sh.angle + ((sh.gapSide + 0.5) / sh.sides) * Math.PI * 2);
                const gapHalf = (Math.PI / sh.sides) * 0.92;
                if (angleInGap(ang, gapCenter, gapHalf) && dist > sh.radius - 4) {
                  sh.alive = false;
                  peBall.colorIdx = (peBall.colorIdx + 1) % palette.length;
                  spawnBurst(particles, peBall.x, peBall.y, sh.color, 26);
                  if (audioSamples) addSynthPop(audioSamples, simTime, 660, 0.25);
                } else if (dist >= sh.radius - peBall.r - 4 && dist < sh.radius + peBall.r + 2) {
                  const nx = dx / Math.max(1, dist);
                  const ny = dy / Math.max(1, dist);
                  const dot = peBall.vx * nx + peBall.vy * ny;
                  if ((dist < sh.radius && dot > 0) || (dist > sh.radius && dot < 0)) {
                    peBall.vx -= 2 * dot * nx;
                    peBall.vy -= 2 * dot * ny;
                    const targetR = dist < sh.radius ? sh.radius - peBall.r - 5 : sh.radius + peBall.r + 5;
                    peBall.x = cx + nx * targetR;
                    peBall.y = cy + ny * targetR;
                    if (audioSamples) addSynthPop(audioSamples, simTime, 340, 0.12);
                  }
                }
              }
            }
            const adx = peBall.x - cx;
            const ady = peBall.y - cy;
            const adist = Math.hypot(adx, ady);
            if (adist > 350 || !polyShells.some((sh) => sh.alive)) {
              level += 1;
              polyShells = buildPolyShells(level);
              peBall.x = cx;
              peBall.y = cy - 15;
              const a = randAngle();
              peBall.vx = Math.cos(a) * 350 * speedMul;
              peBall.vy = Math.sin(a) * 350 * speedMul;
            }
          }

          for (const sh of polyShells) {
            if (!sh.alive) continue;
            for (let i = 0; i < sh.sides; i++) {
              if (i === sh.gapSide) continue;
              const a0 = sh.angle + (i / sh.sides) * Math.PI * 2;
              const a1 = sh.angle + ((i + 1) / sh.sides) * Math.PI * 2;
              drawLineAA(
                frameBuf,
                cx + Math.cos(a0) * sh.radius,
                cy + Math.sin(a0) * sh.radius,
                cx + Math.cos(a1) * sh.radius,
                cy + Math.sin(a1) * sh.radius,
                5,
                sh.color[0],
                sh.color[1],
                sh.color[2],
                0.96,
              );
            }
          }
          const pc = palette[peBall.colorIdx];
          drawCircleSDF(frameBuf, peBall.x, peBall.y, peBall.r + 6, pc[0], pc[1], pc[2], 0.35);
          drawCircleSDF(frameBuf, peBall.x, peBall.y, peBall.r, 255, 255, 255, 1);
          drawCounterBox(frameBuf, `LVL ${String(level).padStart(2, '0')}`, 115, 22, pc);
        } else if (style === 'laser-sweep') {
          const rotSpeeds = [1.45 * speedMul, -2.05 * speedMul, 2.75 * speedMul];
          lsAngles = lsAngles.map((a, idx) => normalizeAngle(a + rotSpeeds[idx] * dt));

          drawRingAA(frameBuf, cx, cy, lsArenaR, 5, 0, 0, 120, 210, 255, 0.75);
          lsAngles.forEach((a, idx) => {
            const lc = palette[(level + idx * 2) % palette.length];
            const ex = cx + Math.cos(a) * (lsArenaR - 4);
            const ey = cy + Math.sin(a) * (lsArenaR - 4);
            drawLineAA(frameBuf, cx, cy, ex, ey, 6, lc[0], lc[1], lc[2], 0.32);
            drawLineAA(frameBuf, cx, cy, ex, ey, 2.4, 255, 255, 255, 0.95);
          });

          for (const tgt of lsTargets) {
            if (tgt.hitCooldown > 0) tgt.hitCooldown = Math.max(0, tgt.hitCooldown - dt);
            if (tgt.pulse > 0) tgt.pulse = Math.max(0, tgt.pulse - dt * 3);
            const ta = normalizeAngle(Math.atan2(tgt.y - cy, tgt.x - cx));
            for (const a of lsAngles) {
              if (tgt.hitCooldown <= 0 && angleInGap(ta, a, 0.055)) {
                tgt.hitCooldown = 0.42;
                tgt.pulse = 1;
                lsScore += 1;
                spawnBurst(particles, tgt.x, tgt.y, tgt.color, 6);
                if (audioSamples && lsScore % 3 === 0) addSynthPop(audioSamples, simTime, 380 + (lsScore % 18) * 28, 0.12);
                break;
              }
            }
            const rDraw = tgt.r + tgt.pulse * 6;
            drawCircleSDF(frameBuf, tgt.x, tgt.y, rDraw + 4, tgt.color[0], tgt.color[1], tgt.color[2], 0.25 + tgt.pulse * 0.4);
            drawCircleSDF(frameBuf, tgt.x, tgt.y, rDraw, tgt.color[0], tgt.color[1], tgt.color[2], 0.95);
          }
          drawCircleSDF(frameBuf, cx, cy, 18, 255, 255, 255, 0.95);
          const scCol = palette[level % palette.length];
          drawCounterBox(frameBuf, `HITS ${String(lsScore).padStart(3, '0')}`, 115, 22, scCol);
        }

        // Particles on top
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.vy += 260 * dt;
          p.life -= dt;
          if (p.life <= 0) {
            particles.splice(i, 1);
            continue;
          }
          const a = Math.max(0, Math.min(1, p.life / p.maxLife));
          drawCircleSDF(frameBuf, p.x, p.y, p.r || 3, p.color[0], p.color[1], p.color[2], a);
        }

        const ok = ffProc.stdin.write(frameBuf);
        if (!ok) {
          await new Promise((res) => ffProc.stdin.once('drain', res));
        }

        if (f % 30 === 0 || f === totalFrames - 1) {
          const pct = Math.min(92, Math.max(2, Math.round((f / totalFrames) * 90)));
          await updateDb((d) => {
            const t = d.downloadJobs?.find((j) => j.id === jobId);
            if (t && t.status === 'downloading') t.progress = pct;
          }).catch(() => {});
        }
      }

      ffProc.stdin.end();
      await ffDone;

      if (withSound && audioSamples) {
        await writeWav(audioWavPath, audioSamples, sampleRate);
        await new Promise((resolve, reject) => {
          const mux = spawn(
            FFMPEG_BIN,
            ['-y', '-i', rawOutPath, '-i', audioWavPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', outPath],
            { windowsHide: true },
          );
          let err = '';
          mux.stderr.on('data', (d) => { err += d.toString(); });
          mux.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err))));
        });
        await fs.unlink(rawOutPath).catch(() => {});
        await fs.unlink(audioWavPath).catch(() => {});
      }

      const meta = await probeMedia(outPath);
      const bgId = uuid();
      const thumbName = `thumb-${bgId}.jpg`;
      await captureThumbnail(outPath, Math.min(2, meta.duration / 2), path.join(BG_VIDEOS_DIR, thumbName)).catch(() => {});

      const bgRecord = {
        id: bgId,
        name: job.title,
        filename: outFilename,
        filePath: outPath,
        url: `/media/bg-videos/${outFilename}`,
        videoUrl: `/media/bg-videos/${outFilename}`,
        thumbUrl: `/media/bg-videos/${thumbName}`,
        duration: Number(meta.duration.toFixed(2)),
        width: meta.width,
        height: meta.height,
        generated: true,
        createdAt: new Date().toISOString(),
      };

      await updateDb((d) => {
        d.bgVideos = d.bgVideos || [];
        d.bgVideos.unshift(bgRecord);
        const t = d.downloadJobs?.find((j) => j.id === jobId);
        if (t) {
          t.status = 'ready';
          t.progress = 100;
          t.projectId = bgId;
        }
      });
    } catch (err) {
      await fs.unlink(audioWavPath).catch(() => {});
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
