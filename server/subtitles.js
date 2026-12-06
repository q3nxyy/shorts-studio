import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { detectSilences, extractAudioSnippet, runFfmpeg } from './ffmpeg.js';
import { generateGeminiJson } from './gemini.js';
import { TEMP_DIR } from './store.js';

export function hexToAssColor(hex = '#ffffff', alphaByte = '00') {
  const clean = hex.replace('#', '').padEnd(6, '0').slice(0, 6);
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H${alphaByte}${b}${g}${r}`.toUpperCase();
}

function formatAssTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const whole = Math.floor(rem);
  const cs = Math.min(99, Math.floor((rem - whole) * 100));
  return `${h}:${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function splitLongCaption(start, end, text, maxWords = 5) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) {
    return [{ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), text: text.trim() }];
  }
  const chunks = [];
  const totalDur = Math.max(0.4, end - start);
  const totalWords = words.length;
  let offsetWords = 0;
  while (offsetWords < totalWords) {
    const slice = words.slice(offsetWords, offsetWords + maxWords);
    const cStart = start + (offsetWords / totalWords) * totalDur;
    const cEnd = start + (Math.min(totalWords, offsetWords + slice.length) / totalWords) * totalDur;
    chunks.push({
      start: Number(cStart.toFixed(2)),
      end: Number(cEnd.toFixed(2)),
      text: slice.join(' '),
    });
    offsetWords += maxWords;
  }
  return chunks;
}

export async function generateSubtitlesForClip({
  videoPath,
  startSec,
  endSec,
  openaiApiKey = '',
  geminiApiKey = '',
  transcriptText = '',
  language = 'ru',
}) {
  const duration = Math.max(1, endSec - startSec);
  const snippetPath = path.join(TEMP_DIR, `sub-audio-${uuid()}.mp3`);

  try {
    await extractAudioSnippet(videoPath, startSec, duration, snippetPath);

    // 1. OpenAI Whisper
    if (openaiApiKey?.trim()) {
      const audioBuf = await fs.readFile(snippetPath);
      const form = new FormData();
      form.append('file', new Blob([audioBuf], { type: 'audio/mpeg' }), 'clip.mp3');
      form.append('model', 'whisper-1');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'segment');
      if (language) form.append('language', language);

      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiApiKey.trim()}` },
        body: form,
      });

      if (!res.ok) {
        const err = await res.text();
        throw new Error(`OpenAI Whisper ${res.status}: ${err.slice(0, 250)}`);
      }
      const data = await res.json();
      const segs = Array.isArray(data.segments) ? data.segments : [];
      const captions = segs.flatMap((seg) => splitLongCaption(seg.start, seg.end, seg.text || '', 4));
      return { engine: 'openai-whisper', subtitles: captions };
    }

    // 2. Gemini API transcription
    if (geminiApiKey?.trim()) {
      const audioBuf = await fs.readFile(snippetPath);
      const prompt = [
        `Дословно транскрибируй звучащую речь из этого аудио (${duration.toFixed(1)} сек) на языке "${language}".`,
        `Разбей только реально произнесённые реплики на короткие субтитры (по 2-4 слова, как в Shorts/Reels), с точными таймингами start/end под голос.`,
        `ВАЖНО: не выдумывай фразы и не добавляй субтитры на тишину или музыку без слов — если речи нет, верни [].`,
        `Верни ТОЛЬКО JSON-массив: [{"start": number, "end": number, "text": "текст"}].`,
        `Тайминги строго в диапазоне 0..${duration.toFixed(1)}.`,
      ].join('\n');

      const { data: parsed } = await generateGeminiJson({
        apiKey: geminiApiKey,
        temperature: 0.1,
        label: 'Gemini Subtitles',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: 'audio/mp3',
              data: audioBuf.toString('base64'),
            },
          },
        ],
      });
      if (Array.isArray(parsed) && parsed.length > 0) {
        const captions = parsed.map((c) => ({
          start: Math.max(0, Number(c.start || 0)),
          end: Math.min(duration, Math.max(Number(c.start || 0) + 0.3, Number(c.end || 1))),
          text: String(c.text || '').trim(),
        })).filter((c) => c.text);
        return { engine: 'gemini-ai', subtitles: captions };
      }
    }

    // 3. Local speech-activity segmentation (with optional manual transcript alignment)
    const silences = await detectSilences(snippetPath, { noiseDb: -34, minDuration: 0.3 }).catch(() => []);
    const speechWindows = [];
    let cursor = 0;
    for (const sil of silences) {
      if (sil.start - cursor >= 0.4) {
        speechWindows.push({ start: Number(cursor.toFixed(2)), end: Number(sil.start.toFixed(2)) });
      }
      cursor = Math.max(cursor, sil.end);
    }
    if (duration - cursor >= 0.4) {
      speechWindows.push({ start: Number(cursor.toFixed(2)), end: Number(duration.toFixed(2)) });
    }
    if (speechWindows.length === 0) {
      // Fallback 2.5s cadence
      for (let t = 0; t < duration; t += 2.5) {
        speechWindows.push({ start: Number(t.toFixed(2)), end: Number(Math.min(duration, t + 2.4).toFixed(2)) });
      }
    }

    // Split overly long speech windows into <=3s captions
    const refined = [];
    for (const w of speechWindows) {
      const len = w.end - w.start;
      if (len <= 3.2) {
        refined.push(w);
      } else {
        const parts = Math.ceil(len / 2.6);
        const step = len / parts;
        for (let i = 0; i < parts; i++) {
          refined.push({
            start: Number((w.start + i * step).toFixed(2)),
            end: Number((w.start + (i + 1) * step).toFixed(2)),
          });
        }
      }
    }

    if (transcriptText?.trim()) {
      const words = transcriptText.trim().split(/\s+/).filter(Boolean);
      const totalSpeechDur = refined.reduce((acc, w) => acc + (w.end - w.start), 0) || duration;
      let wordIdx = 0;
      const aligned = refined.map((w, idx) => {
        const share = (w.end - w.start) / totalSpeechDur;
        const count = idx === refined.length - 1
          ? words.length - wordIdx
          : Math.max(1, Math.round(share * words.length));
        const chunk = words.slice(wordIdx, wordIdx + count).join(' ');
        wordIdx += count;
        return { start: w.start, end: w.end, text: chunk || `[Речь #${idx + 1}]` };
      });
      return { engine: 'local-aligned', subtitles: aligned };
    }

    // Never generate fake placeholder phrases ("Фраза 1...") if user didn't pass text or AI key
    return { engine: 'none', subtitles: [] };
  } finally {
    await fs.unlink(snippetPath).catch(() => {});
  }
}

export function buildAssContent({ subtitles = [], subtitleStyle = {} }) {
  const preset = subtitleStyle.preset || 'viral-yellow';
  const fontSize = Number(subtitleStyle.fontSize || 58);
  const uppercase = Boolean(subtitleStyle.uppercase);
  const position = subtitleStyle.position || 'bottom';

  // Alignment in ASS numpad: 2=bottom-center, 5=middle-center, 8=top-center
  const alignment = position === 'top' ? 8 : position === 'center' ? 5 : 2;
  const marginV = position === 'bottom' ? 280 : position === 'top' ? 220 : 40;

  let primaryColour = '&H0000EAFF'; // bright yellow (#FFEA00)
  let outlineColour = '&H00000000';
  let backColour = '&H80000000';
  let borderStyle = 1;
  let outline = 5;
  let shadow = 2;

  if (preset === 'clean-white') {
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H00101010';
    outline = 4;
    shadow = 2;
  } else if (preset === 'neon-cyan') {
    primaryColour = '&H00FFE600';
    outlineColour = '&H00180904';
    outline = 5;
    shadow = 3;
  } else if (preset === 'box-dark') {
    primaryColour = '&H00FFFFFF';
    outlineColour = '&H30000000';
    backColour = '&H30000000';
    borderStyle = 3;
    outline = 12;
    shadow = 0;
  }

  const header = `[Script Info]
Title: Shorts Studio Subtitles
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 1
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,${fontSize},${primaryColour},&H000000FF,${outlineColour},${backColour},-1,0,0,0,100,100,0,0,${borderStyle},${outline},${shadow},${alignment},70,70,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events = subtitles
    .filter((s) => s.text && s.end > s.start)
    .map((s) => {
      let txt = String(s.text).replace(/\r?\n/g, '\\N');
      if (uppercase) txt = txt.toUpperCase();
      // Subtle pop-in animation using ASS \t
      const anim = '{\\fscx92\\fscy92\\t(0,80,\\fscx100\\fscy100)}';
      return `Dialogue: 0,${formatAssTime(s.start)},${formatAssTime(s.end)},Default,,0,0,0,,${anim}${txt}`;
    });

  return header + events.join('\n') + '\n';
}

export function parseSrt(srtText) {
  const blocks = srtText.trim().split(/\r?\n\r?\n+/);
  const result = [];
  const toSec = (ts) => {
    const m = ts.trim().match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
  };
  for (const b of blocks) {
    const lines = b.split(/\r?\n/);
    const timeLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeLineIdx === -1) continue;
    const [s, e] = lines[timeLineIdx].split('-->');
    const text = lines.slice(timeLineIdx + 1).join(' ').trim();
    if (text) result.push({ start: Number(toSec(s).toFixed(2)), end: Number(toSec(e).toFixed(2)), text });
  }
  return result;
}
