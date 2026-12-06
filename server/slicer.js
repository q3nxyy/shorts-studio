import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { analyzeAudioEnergy, detectSilences, extractAudioSnippet } from './ffmpeg.js';
import { generateGeminiJson } from './gemini.js';
import { TEMP_DIR } from './store.js';

const AD_TEXT_RE = /(?:реклам|спонсор|интеграц|промокод|скидк[аеуи].*по ссылке|переходи по ссылке|по ссылке в описан|qr-?код|букмек|ставк[аи]|казин|мерч|розыгрыш.*приз|ad\s*read|sponsor)/i;

function extractYouTubeId(rawUrl = '') {
  try {
    const u = new URL(String(rawUrl));
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').split('/')[0] || '';
    }
    if (u.hostname.includes('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'embed') return parts[1] || '';
    }
  } catch {
    return '';
  }
  return '';
}

async function fetchSponsorSkipRanges(sourceUrl = '') {
  const videoId = extractYouTubeId(sourceUrl);
  if (!videoId) return [];
  try {
    const categories = encodeURIComponent(JSON.stringify(['sponsor', 'selfpromo', 'interaction']));
    const res = await fetch(
      `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${categories}`,
      { signal: AbortSignal.timeout(4500) },
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .map((item) => ({
        start: Number(item?.segment?.[0] || 0),
        end: Number(item?.segment?.[1] || 0),
        category: String(item?.category || 'sponsor'),
      }))
      .filter((r) => r.end > r.start)
      .sort((a, b) => a.start - b.start);
  } catch {
    return [];
  }
}

function overlapsSkipRange(startSec, endSec, skipRanges = []) {
  for (const r of skipRanges) {
    const ov = Math.min(endSec, r.end) - Math.max(startSec, r.start);
    if (ov > 1.5) return r;
  }
  return null;
}

function snapToSilence(targetSec, silences, maxShift = 3.0, minAllowed = 0, maxAllowed = Infinity) {
  let best = Math.min(maxAllowed, Math.max(minAllowed, targetSec));
  let bestDist = maxShift + 0.001;
  for (const s of silences) {
    const mid = (s.start + s.end) / 2;
    if (mid < minAllowed || mid > maxAllowed) continue;
    const d = Math.abs(mid - targetSec);
    if (d < bestDist) {
      bestDist = d;
      best = mid;
    }
  }
  return Math.max(0, Number(best.toFixed(2)));
}

function buildEnergyBuckets(points, durationSec) {
  const bucketCount = Math.max(1, Math.ceil(durationSec));
  const buckets = new Float64Array(bucketCount).fill(-45);
  const counts = new Uint16Array(bucketCount);
  for (const p of points) {
    const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor(p.t)));
    if (counts[idx] === 0) buckets[idx] = p.lufs;
    else buckets[idx] = (buckets[idx] * counts[idx] + p.lufs) / (counts[idx] + 1);
    counts[idx] += 1;
  }
  return buckets;
}

function sliceByPeaks({ duration, targetDurationSec, minDurationSec, maxDurationSec, maxClips, energyPoints, silences, startOffsetSec = 0, skipRanges = [] }) {
  const offset = Math.max(0, Math.min(duration - 1, Number(startOffsetSec || 0)));
  const remaining = Math.max(0, duration - offset);
  const winLen = Math.min(Math.max(minDurationSec, targetDurationSec), Math.max(minDurationSec, remaining));
  if (remaining <= maxDurationSec) {
    return [{
      startSec: Number(offset.toFixed(2)),
      endSec: Number(duration.toFixed(2)),
      score: 92,
      reason: offset > 0 ? 'Весь оставшийся фрагмент укладывается в формат Shorts' : 'Полный ролик укладывается в формат Shorts',
    }];
  }

  const buckets = buildEnergyBuckets(energyPoints, duration);
  const candidates = [];
  const step = Math.max(2, Math.floor(winLen / 4));

  for (let start = offset; start + minDurationSec <= duration; start += step) {
    const rawEnd = Math.min(duration, start + winLen);
    const snappedStart = snapToSilence(start, silences, 2.5, Math.max(offset, start - 2.5), start + 2.5);
    const segStart = snappedStart < rawEnd - minDurationSec ? snappedStart : start;
    const maxAllowedEnd = Math.min(duration, segStart + maxDurationSec);
    const snappedEnd = snapToSilence(Math.min(maxAllowedEnd, segStart + winLen), silences, 2.5, segStart + minDurationSec, maxAllowedEnd);
    const segEnd = snappedEnd >= segStart + minDurationSec ? snappedEnd : Math.min(maxAllowedEnd, rawEnd);

    let sum = 0;
    let peak = -70;
    let n = 0;
    const vals = [];
    for (let s = Math.floor(segStart); s < Math.min(buckets.length, Math.ceil(segEnd)); s++) {
      const v = buckets[s];
      sum += v;
      vals.push(v);
      if (v > peak) peak = v;
      n++;
    }
    const avg = n > 0 ? sum / n : -40;
    let variance = 0;
    if (n > 1) {
      for (const v of vals) variance += (v - avg) * (v - avg);
      variance = Math.sqrt(variance / n);
    }
    const segStartNum = Number(segStart.toFixed(2));
    const segEndNum = Number(segEnd.toFixed(2));
    if (overlapsSkipRange(segStartNum, segEndNum, skipRanges)) continue;

    // Unclamped relative score prevents modern loud videos from all clamping to 99
    const rawScore = avg * 1.0 + peak * 0.9 + variance * 0.85;
    candidates.push({
      startSec: segStartNum,
      endSec: segEndNum,
      rawScore,
      score: 85,
      reason: peak > -12 ? 'Высокий пик эмоций / громкости + чистая пауза' : 'Динамичный отрезок речи',
    });
  }

  let minRaw = Infinity;
  let maxRaw = -Infinity;
  for (const c of candidates) {
    if (c.rawScore < minRaw) minRaw = c.rawScore;
    if (c.rawScore > maxRaw) maxRaw = c.rawScore;
  }
  const span = Math.max(0.5, maxRaw - minRaw);
  for (const c of candidates) {
    c.score = Math.max(70, Math.min(99, Math.round(70 + ((c.rawScore - minRaw) / span) * 29)));
  }

  candidates.sort((a, b) => b.rawScore - a.rawScore);
  const minGap = remaining > maxClips * winLen * 1.8 ? Math.min(10, Math.round(winLen * 0.25)) : 2;
  const picked = [];
  for (const cand of candidates) {
    const overlaps = picked.some((p) => !(cand.endSec + minGap <= p.startSec || cand.startSec >= p.endSec + minGap));
    if (!overlaps) {
      picked.push(cand);
      if (picked.length >= maxClips) break;
    }
  }
  picked.sort((a, b) => a.startSec - b.startSec);
  return picked;
}

function sliceUniform({ duration, targetDurationSec, minDurationSec, maxDurationSec, maxClips, silences, startOffsetSec = 0, skipRanges = [] }) {
  const clips = [];
  const offset = Math.max(0, Number(startOffsetSec || 0));
  let cursor = offset;
  const maxLen = Math.max(minDurationSec, maxDurationSec || targetDurationSec);
  while (cursor + minDurationSec <= duration && clips.length < maxClips) {
    const rawEnd = Math.min(duration, cursor + Math.min(targetDurationSec, maxLen));
    const maxAllowedEnd = Math.min(duration, cursor + maxLen);
    const endSec = rawEnd < duration
      ? snapToSilence(rawEnd, silences, 2.5, cursor + minDurationSec, maxAllowedEnd)
      : maxAllowedEnd;
    const finalEnd = Math.min(maxAllowedEnd, endSec - cursor >= minDurationSec ? endSec : rawEnd);
    const hitAd = overlapsSkipRange(cursor, finalEnd, skipRanges);
    if (hitAd) {
      cursor = Math.max(cursor + 2, Number(hitAd.end.toFixed(2)));
      continue;
    }
    clips.push({
      startSec: Number(cursor.toFixed(2)),
      endSec: Number(finalEnd.toFixed(2)),
      score: 80,
      reason: 'Равномерная нарезка с выравниванием по паузе',
    });
    cursor = finalEnd;
  }
  if (clips.length === 0 && duration > offset) {
    clips.push({
      startSec: Number(offset.toFixed(2)),
      endSec: Number(Math.min(duration, offset + maxLen).toFixed(2)),
      score: 80,
      reason: offset > 0 ? 'Оставшийся клип' : 'Весь клип',
    });
  }
  return clips;
}

function normalizeGeminiBounds(item, offset, totalDuration, minDurationSec, maxDurationSec, targetDurationSec) {
  let startSec = Math.max(offset, Math.min(totalDuration - 2, Number(item?.startSec || 0) + offset));
  let rawEnd = Number(item?.endSec || 0) > Number(item?.startSec || 0)
    ? Number(item.endSec) + offset
    : startSec + targetDurationSec;
  let endSec = Math.min(totalDuration, startSec + maxDurationSec, Math.max(startSec + 2, rawEnd));

  // Enforce requested minimum length (e.g. when user chose 40s instead of 15s highlights)
  if (endSec - startSec < minDurationSec) {
    const desiredEnd = Math.min(totalDuration, startSec + Math.min(maxDurationSec, targetDurationSec));
    endSec = Math.max(endSec, desiredEnd);
    if (endSec - startSec < minDurationSec) {
      startSec = Math.max(offset, endSec - Math.min(maxDurationSec, targetDurationSec));
    }
  }
  return {
    startSec: Number(startSec.toFixed(2)),
    endSec: Number(endSec.toFixed(2)),
  };
}

async function sliceWithGemini({ project, targetDurationSec, minDurationSec, maxDurationSec, maxClips, apiKey, startOffsetSec = 0, skipRanges = [] }) {
  const audioId = uuid();
  const audioPath = path.join(TEMP_DIR, `analyze-${audioId}.mp3`);
  const offset = Math.max(0, Number(startOffsetSec || 0));
  // Analyze up to 15 minutes from offset in compact 24kbps mono mp3 (~2.7MB)
  const analyzeDur = Math.min(Math.max(1, (project.duration || 600) - offset), 900);
  await extractAudioSnippet(project.filePath, offset, analyzeDur, audioPath, '24k');
  const audioBytes = await fs.readFile(audioPath);
  await fs.unlink(audioPath).catch(() => {});

  const localSkips = skipRanges
    .filter((r) => r.end > offset && r.start < offset + analyzeDur)
    .map((r) => `${Math.max(0, Math.round(r.start - offset))}-${Math.min(Math.round(analyzeDur), Math.round(r.end - offset))}с`)
    .slice(0, 12);
  const requestCount = Math.min(18, maxClips + 4);
  const minPromptSec = Math.max(6, Math.round(minDurationSec));
  const maxPromptSec = Math.max(minPromptSec, Math.round(maxDurationSec));
  const targetPromptSec = Math.max(minPromptSec, Math.min(maxPromptSec, Math.round(targetDurationSec)));

  const prompt = [
    `Проанализируй аудиодорожку видео (${Math.round(analyzeDur)} сек).`,
    `Найди до ${requestCount} самых вирусных, эмоциональных и цепляющих НЕПЕРЕСЕКАЮЩИХСЯ моментов.`,
    `ОБЯЗАТЕЛЬНЫЙ ХРОНОМЕТРАЖ: длительность КАЖДОГО клипа (endSec - startSec) должна быть строго от ${minPromptSec} до ${maxPromptSec} секунд (цель ровно около ${targetPromptSec} сек). Запрещено делать короткие нарезки короче ${minPromptSec} секунд!`,
    `СТРОГИЙ ЗАПРЕТ НА РЕКЛАМУ: полностью ИСКЛЮЧАЙ любые спонсорские интеграции, нативную рекламу, промокоды, призывы купить/подписаться/перейти по ссылке или QR-коду, упоминания брендов/букмекеров/VPN/магазинов/розыгрышей и рекламные вставки.`,
    localSkips.length > 0 ? `Известные рекламные интервалы (запрещено брать): ${localSkips.join(', ')}.` : '',
    `Для каждого момента верни строго JSON-массив объектов вида:`,
    `[{"startSec": number, "endSec": number, "isAd": false, "hookText": "одна короткая цепляющая плашка на экран (2-5 слов, например: Он сделал это!)", "title": "короткий заголовок ролика", "reason": "почему момент зайдёт", "score": 70..99, "description": "краткое описание", "hashtags": ["#shorts", "#reels", "#tiktok"]}]`,
    `ВАЖНО: startSec и endSec строго в пределах 0..${Math.round(analyzeDur)}, и (endSec - startSec) от ${minPromptSec} до ${maxPromptSec} сек. Поле isAd ставь true, если хоть немного похоже на рекламу. Не добавляй субтитры сюда — верни только валидный JSON.`,
  ].filter(Boolean).join('\n');

  const { data: parsed } = await generateGeminiJson({
    apiKey,
    temperature: 0.3,
    label: 'Gemini AI нарезка',
    parts: [
      { text: prompt },
      {
        inlineData: {
          mimeType: 'audio/mp3',
          data: audioBytes.toString('base64'),
        },
      },
    ],
  });
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Gemini не вернул сегменты');
  }
  const picked = [];
  for (const item of parsed) {
    if (item?.isAd) continue;
    const combined = `${item?.title || ''} ${item?.hookText || ''} ${item?.reason || ''} ${item?.description || ''}`;
    if (AD_TEXT_RE.test(combined)) continue;
    const { startSec, endSec } = normalizeGeminiBounds(item, offset, project.duration, minDurationSec, maxDurationSec, targetDurationSec);
    if (overlapsSkipRange(startSec, endSec, skipRanges)) continue;
    // Also prevent overlapping already picked extended clips
    if (picked.some((p) => !(endSec + 1 <= p.startSec || startSec >= p.endSec + 1))) continue;
    picked.push({
      startSec,
      endSec,
      hookText: String(item.hookText || item.title || '').trim(),
      title: item.title || `Вирусный момент #${picked.length + 1}`,
      reason: item.reason || 'Отобрано Gemini AI',
      score: Number(item.score || 90),
      description: item.description || '',
      hashtags: Array.isArray(item.hashtags) ? item.hashtags : ['#shorts', '#reels', '#tiktok'],
      subtitles: [],
    });
    if (picked.length >= maxClips) break;
  }
  return picked;
}

export async function autoSliceVideo({
  project,
  mode = 'hybrid',
  targetDurationSec = 35,
  minDurationSec = 15,
  maxDurationSec = 58,
  maxClips = 5,
  geminiApiKey = '',
  startOffsetSec = 0,
  clipNumberOffset = 0,
}) {
  const duration = Number(project.duration || 0);
  if (duration <= 0) {
    throw new Error('Не удалось определить длительность видео');
  }

  let segments = [];
  let usedEngine = mode;
  const skipRanges = await fetchSponsorSkipRanges(project.sourceUrl).catch(() => []);
  if (skipRanges.length > 0) {
    console.log(`[Slicer] Loaded ${skipRanges.length} SponsorBlock ad/promo ranges to skip.`);
  }

  if ((mode === 'ai' || mode === 'hybrid') && geminiApiKey?.trim()) {
    try {
      segments = await sliceWithGemini({
        project,
        targetDurationSec,
        minDurationSec,
        maxDurationSec,
        maxClips,
        apiKey: geminiApiKey.trim(),
        startOffsetSec,
        skipRanges,
      });
      usedEngine = 'gemini-ai';
    } catch (err) {
      if (mode === 'ai') throw err;
      console.warn('Gemini auto-slice failed, falling back to audio peaks:', err.message);
    }
  }

  if (segments.length === 0) {
    const silences = project.hasAudio ? await detectSilences(project.filePath).catch(() => []) : [];
    if (mode === 'uniform') {
      segments = sliceUniform({ duration, targetDurationSec, minDurationSec, maxDurationSec, maxClips, silences, startOffsetSec, skipRanges });
      usedEngine = 'uniform';
    } else {
      const energyPoints = project.hasAudio ? await analyzeAudioEnergy(project.filePath, duration).catch(() => []) : [];
      if (energyPoints.length > 0) {
        segments = sliceByPeaks({ duration, targetDurationSec, minDurationSec, maxDurationSec, maxClips, energyPoints, silences, startOffsetSec, skipRanges });
        usedEngine = 'audio-peaks';
      } else {
        segments = sliceUniform({ duration, targetDurationSec, minDurationSec, maxDurationSec, maxClips, silences, startOffsetSec, skipRanges });
        usedEngine = 'uniform';
      }
    }
  }

  return {
    usedEngine,
    segments: segments.map((seg, i) => ({
      startSec: seg.startSec,
      endSec: seg.endSec,
      duration: Number((seg.endSec - seg.startSec).toFixed(2)),
      score: seg.score ?? 85,
      reason: seg.reason || 'Автонарезка',
      hookText: seg.hookText || '',
      title: seg.title || `${project.name.replace(/\.[^.]+$/, '')} — Шортс #${clipNumberOffset + i + 1}`,
      description: seg.description || `Лучший фрагмент из видео «${project.name}»`,
      hashtags: seg.hashtags || ['#shorts', '#reels', '#tiktok'],
      subtitles: [],
    })),
  };
}
