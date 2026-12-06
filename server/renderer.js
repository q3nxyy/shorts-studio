import fs from 'node:fs/promises';
import path from 'node:path';
import { v4 as uuid } from 'uuid';
import { runFfmpeg } from './ffmpeg.js';
import { buildAssContent } from './subtitles.js';
import { RENDERS_DIR, TEMP_DIR } from './store.js';

function escapeDrawtext(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%');
}

function getFontSpec() {
  // Check common Windows fonts; Arial is standard on Windows
  return 'C\\:/Windows/Fonts/arialbd.ttf';
}

function resolveOverlayFont(fontFamily = 'impact', fontWeight = 700) {
  const w = Number(fontWeight || 700);
  const bold = w >= 600;
  const heavy = w >= 800;
  const map = {
    impact: 'impact.ttf',
    arial: heavy ? 'ariblk.ttf' : bold ? 'arialbd.ttf' : 'arial.ttf',
    bahnschrift: 'bahnschrift.ttf',
    trebuchet: bold ? 'trebucbd.ttf' : 'trebuc.ttf',
    georgia: bold ? 'georgiab.ttf' : 'georgia.ttf',
    comic: bold ? 'comicbd.ttf' : 'comic.ttf',
    consolas: bold ? 'consolab.ttf' : 'consola.ttf',
  };
  const file = map[fontFamily] || map.impact;
  return `C\\:/Windows/Fonts/${file}`;
}

function buildFreezeTimeline(validLayers, clipDuration) {
  const rawFreezes = validLayers
    .filter((v) => v.layer.midrollFreeze)
    .map((v) => {
      const speed = Math.max(0.25, Math.min(4, Number(v.layer.speed || 1)));
      const baseDur = v.isVideoBanner && v.asset.duration
        ? v.asset.duration / speed
        : v.eSec > v.sSec
        ? v.eSec - v.sSec
        : 3;
      const dur = Math.max(0.5, Number(baseDur.toFixed(3)));
      const freezeAt = Math.max(0.2, Math.min(clipDuration - 0.2, v.sSec));
      return { entry: v, freezeAt, dur };
    })
    .sort((a, b) => a.freezeAt - b.freezeAt);

  const freezeWindows = [];
  let accFreeze = 0;
  let lastFreezeAt = 0;
  for (const item of rawFreezes) {
    const freezeAt = Math.max(lastFreezeAt, Math.min(clipDuration - 0.15, item.freezeAt));
    const outStart = Number((freezeAt + accFreeze).toFixed(3));
    const outEnd = Number((outStart + item.dur).toFixed(3));
    freezeWindows.push({ ...item, freezeAt, outStart, outEnd });
    accFreeze += item.dur;
    lastFreezeAt = Math.min(clipDuration - 0.15, freezeAt + 0.05);
  }

  const totalOutDuration = Number((clipDuration + accFreeze).toFixed(3));
  const parts = [];
  if (freezeWindows.length > 0) {
    let cursor = 0;
    for (const fw of freezeWindows) {
      if (fw.freezeAt - cursor >= 0.04) {
        parts.push({ type: 'seg', start: cursor, end: fw.freezeAt });
      }
      parts.push({ type: 'hold', freezeAt: fw.freezeAt, dur: fw.dur, entry: fw.entry });
      cursor = fw.freezeAt;
    }
    if (clipDuration - cursor >= 0.04) {
      parts.push({ type: 'seg', start: cursor, end: clipDuration });
    }
  }

  return { freezeWindows, totalOutDuration, parts };
}

function shiftOutputTime(srcSec, freezeWindows) {
  let shift = 0;
  for (const fw of freezeWindows) {
    if (srcSec >= fw.freezeAt) shift += fw.dur;
  }
  return Number((srcSec + shift).toFixed(3));
}

export async function renderShortClip({
  clip,
  project,
  bannersById,
  bgVideosById = new Map(),
  reactionVideosById = new Map(),
  onProgress,
}) {
  const clipDuration = Math.max(1, Number((clip.endSec - clip.startSec).toFixed(3)));
  const outFilename = `short-${clip.id}-${Date.now()}.mp4`;
  const outPath = path.join(RENDERS_DIR, outFilename);
  const jobTempDir = path.join(TEMP_DIR, `job-${clip.id}-${uuid()}`);
  await fs.mkdir(jobTempDir, { recursive: true });

  try {
    const args = ['-y'];
    // Input 0: Main input trimmed cleanly
    args.push('-ss', String(clip.startSec), '-t', String(clipDuration), '-i', project.filePath);
    let nextInputIndex = 1;

    const layoutMode = clip.layoutMode || 'blur-fill';
    const bgVideoAsset =
      layoutMode === 'split-screen' && clip.bgVideoId ? bgVideosById.get(clip.bgVideoId) : null;
    let bgVideoInputIndex = -1;
    if (bgVideoAsset) {
      bgVideoInputIndex = nextInputIndex++;
      args.push('-stream_loop', '-1', '-t', String(clipDuration), '-i', bgVideoAsset.filePath);
    }

    const reactionAsset =
      layoutMode === 'reaction-split' && clip.reactionVideoId ? reactionVideosById.get(clip.reactionVideoId) : null;
    let reactionInputIndex = -1;
    if (reactionAsset) {
      reactionInputIndex = nextInputIndex++;
      args.push('-stream_loop', '-1', '-t', String(clipDuration), '-i', reactionAsset.filePath);
    }

    // Resolve valid banner layers and compute freeze timeline first
    const resolvedLayers = [];
    for (const layer of clip.bannerLayers || []) {
      const asset = bannersById.get(layer.bannerId);
      if (!asset) continue;
      const ext = path.extname(asset.filePath).toLowerCase();
      const sSec = Math.max(0, Number(layer.startSec || 0));
      const eSec = Number(layer.endSec || 0) > sSec ? Number(layer.endSec) : clipDuration;
      const isVideoBanner = ['.mp4', '.mov', '.webm', '.mkv'].includes(ext);
      const isTimedVideo = isVideoBanner && (Boolean(layer.midrollFreeze) || sSec > 0 || (Number(layer.endSec || 0) > sSec && !layer.loop));
      resolvedLayers.push({ layer, asset, ext, isVideoBanner, isTimedVideo, sSec, eSec, inputIndex: nextInputIndex++ });
    }

    const { freezeWindows, totalOutDuration, parts } = buildFreezeTimeline(resolvedLayers, clipDuration);
    const hasFreeze = freezeWindows.length > 0;
    const freezeByLayerId = new Map(freezeWindows.map((fw) => [fw.entry.layer.id, fw]));

    const validLayers = resolvedLayers;
    for (const item of validLayers) {
      const { ext, isVideoBanner, isTimedVideo } = item;
      if (ext === '.gif') {
        args.push('-ignore_loop', '0', '-t', String(totalOutDuration), '-i', item.asset.filePath);
      } else if (isVideoBanner && !isTimedVideo) {
        args.push('-stream_loop', '-1', '-t', String(totalOutDuration), '-i', item.asset.filePath);
      } else if (isVideoBanner) {
        args.push('-i', item.asset.filePath);
      } else {
        args.push('-loop', '1', '-t', String(totalOutDuration), '-i', item.asset.filePath);
      }
    }

    const filters = [];

    if (layoutMode === 'center-crop') {
      filters.push('[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30[base_raw]');
    } else if (layoutMode === 'split-screen') {
      if (bgVideoInputIndex >= 0) {
        filters.push('[0:v]scale=1080:1152:force_original_aspect_ratio=increase,crop=1080:1152,setsar=1,fps=30[top_v]');
        filters.push(`[${bgVideoInputIndex}:v]scale=1080:768:force_original_aspect_ratio=increase,crop=1080:768,setsar=1,fps=30[bot_v]`);
      } else {
        filters.push('[0:v]split=2[src_top][src_bot]');
        filters.push('[src_top]scale=1080:1152:force_original_aspect_ratio=increase,crop=1080:1152,setsar=1,fps=30[top_v]');
        filters.push('[src_bot]scale=1080:768:force_original_aspect_ratio=increase,crop=1080:768,boxblur=25:3,eq=brightness=-0.28,setsar=1,fps=30[bot_v]');
      }
      filters.push('[top_v][bot_v]vstack=inputs=2[base_raw]');
    } else if (layoutMode === 'reaction-split') {
      // Reaction facecam top 40% (1080x768) + main video bottom 60% (1080x1152)
      if (reactionInputIndex >= 0) {
        filters.push(`[${reactionInputIndex}:v]scale=1080:768:force_original_aspect_ratio=increase,crop=1080:768,setsar=1,fps=30[react_top]`);
        filters.push('[0:v]scale=1080:1152:force_original_aspect_ratio=increase,crop=1080:1152,setsar=1,fps=30[main_bot]');
      } else {
        filters.push('[0:v]split=2[src_top][src_bot]');
        filters.push('[src_top]scale=1080:768:force_original_aspect_ratio=increase,crop=1080:768,boxblur=22:3,eq=brightness=-0.22,setsar=1,fps=30[react_top]');
        filters.push('[src_bot]scale=1080:1152:force_original_aspect_ratio=increase,crop=1080:1152,setsar=1,fps=30[main_bot]');
      }
      filters.push('[react_top][main_bot]vstack=inputs=2[base_raw]');
    } else {
      // blur-fill (default)
      filters.push('[0:v]split=2[bg_src][fg_src]');
      filters.push('[bg_src]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=22:3,eq=brightness=-0.14,setsar=1,fps=30[bg_v]');
      filters.push('[fg_src]scale=1080:1920:force_original_aspect_ratio=decrease,setsar=1,fps=30[fg_v]');
      filters.push('[bg_v][fg_v]overlay=(W-w)/2:(H-h)/2[base_raw]');
    }

    let currentLabel = 'base0';
    if (hasFreeze && parts.length > 0) {
      const splitNames = parts.map((_, idx) => `[b_p_${idx}]`).join('');
      filters.push(`[base_raw]split=${parts.length}${splitNames}`);
      const vLabels = [];
      parts.forEach((p, idx) => {
        const outLbl = `v_p_${idx}`;
        if (p.type === 'seg') {
          filters.push(`[b_p_${idx}]trim=${p.start.toFixed(3)}:${p.end.toFixed(3)},setpts=PTS-STARTPTS[${outLbl}]`);
        } else {
          const holdEnd = Math.min(clipDuration, p.freezeAt + 0.05);
          filters.push(`[b_p_${idx}]trim=${p.freezeAt.toFixed(3)}:${holdEnd.toFixed(3)},setpts=PTS-STARTPTS,loop=loop=-1:size=1:start=0,trim=0:${p.dur.toFixed(3)},setpts=PTS-STARTPTS[${outLbl}]`);
        }
        vLabels.push(`[${outLbl}]`);
      });
      filters.push(`${vLabels.join('')}concat=n=${parts.length}:v=1:a=0,fps=30[base0]`);
    } else {
      filters.push('[base_raw]null[base0]');
    }

    // Apply graphic banner overlays
    for (let i = 0; i < validLayers.length; i++) {
      const { layer, isVideoBanner, isTimedVideo, sSec, eSec, inputIndex } = validLayers[i];
      const widthPx = Math.max(80, Math.min(1080, Math.round((Number(layer.widthPct || 75) / 100) * 1080)));
      const xPct = Math.max(0, Math.min(100, Number(layer.xPct ?? 50)));
      const yPct = Math.max(0, Math.min(100, Number(layer.yPct ?? 82)));
      const opacity = Math.max(0.05, Math.min(1, Number(layer.opacity ?? 1)));
      const speed = Math.max(0.25, Math.min(4, Number(layer.speed || 1)));

      const fw = freezeByLayerId.get(layer.id);
      const layerStart = fw ? fw.outStart : hasFreeze ? shiftOutputTime(sSec, freezeWindows) : sSec;
      const layerEnd = fw
        ? fw.outEnd
        : hasFreeze
        ? Number(layer.endSec || 0) > sSec
          ? shiftOutputTime(eSec, freezeWindows)
          : totalOutDuration
        : eSec;

      const ovScaled = `ov_s_${i}`;
      const nextLabel = `v_ov_${i}`;

      const ovChain = [];
      if (isVideoBanner) {
        if (isTimedVideo || layer.midrollFreeze) {
          ovChain.push(`setpts=(PTS-STARTPTS)/${speed.toFixed(3)}+${layerStart.toFixed(3)}/TB`);
        } else if (Math.abs(speed - 1) > 0.01) {
          ovChain.push(`setpts=(PTS-STARTPTS)/${speed.toFixed(3)}`);
        }
      }
      ovChain.push(`scale=${widthPx}:-2`, 'format=rgba');

      if (layer.chromaKey?.enabled) {
        const keyHex = `0x${(layer.chromaKey.color || '#00ff00').replace('#', '').padEnd(6, '0').slice(0, 6)}`;
        const sim = Math.max(0.02, Math.min(0.8, Number(layer.chromaKey.similarity ?? 0.28)));
        const blend = Math.max(0, Math.min(0.5, Number(layer.chromaKey.blend ?? 0.1)));
        ovChain.push(`colorkey=${keyHex}:${sim.toFixed(2)}:${blend.toFixed(2)}`);
        if (layer.chromaKey.despill !== false && (keyHex.toLowerCase() === '0x00ff00' || keyHex.toLowerCase() === '0x13ff08')) {
          ovChain.push('despill=type=green');
        }
      }

      if (opacity < 0.99) {
        ovChain.push(`colorchannelmixer=aa=${opacity.toFixed(2)}`);
      }

      filters.push(`[${inputIndex}:v]${ovChain.join(',')}[${ovScaled}]`);

      const xExpr = `round(${(xPct / 100).toFixed(4)}*W - w/2)`;
      const yExpr = `round(${(yPct / 100).toFixed(4)}*H - h/2)`;
      const enableExpr = `between(t,${layerStart.toFixed(2)},${layerEnd.toFixed(2)})`;
      const eofMode = isTimedVideo || layer.midrollFreeze ? 'pass' : 'repeat';

      filters.push(`[${currentLabel}][${ovScaled}]overlay=x='${xExpr}':y='${yExpr}':eof_action=${eofMode}:enable='${enableExpr}'[${nextLabel}]`);
      currentLabel = nextLabel;
    }

    // Apply CTA promo badge if enabled
    const cta = clip.ctaBadge;
    if (cta?.enabled && cta?.text?.trim()) {
      const rawStart = Math.max(0, Number(cta.startSec || 0));
      const rawEnd = Number(cta.endSec || 0) > rawStart ? Number(cta.endSec) : clipDuration;
      const sSec = hasFreeze ? shiftOutputTime(rawStart, freezeWindows) : rawStart;
      const eSec = hasFreeze
        ? Number(cta.endSec || 0) > rawStart
          ? shiftOutputTime(rawEnd, freezeWindows)
          : totalOutDuration
        : rawEnd;
      const enableExpr = `between(t,${sSec.toFixed(2)},${eSec.toFixed(2)})`;
      const bgHex = (cta.bgColor || '#ff2e63').replace('#', '0x');
      const txtHex = (cta.textColor || '#ffffff').replace('#', '0x');
      const fontSize = Math.max(20, Math.min(64, Number(cta.fontSize || 34)));
      const boxH = fontSize + 44;
      const boxY = cta.position === 'top' ? 110 : cta.position === 'center' ? 920 : 1560;
      const textY = boxY + Math.round((boxH - fontSize) / 2);

      const boxedLabel = 'v_cta_box';
      const textedLabel = 'v_cta_txt';
      filters.push(
        `[${currentLabel}]drawbox=x=70:y=${boxY}:w=940:h=${boxH}:color=${bgHex}@0.92:t=fill:enable='${enableExpr}'[${boxedLabel}]`,
      );
      filters.push(
        `[${boxedLabel}]drawtext=fontfile='${getFontSpec()}':text='${escapeDrawtext(cta.text.trim())}':fontcolor=${txtHex}:fontsize=${fontSize}:x=(w-text_w)/2:y=${textY}:enable='${enableExpr}'[${textedLabel}]`,
      );
      currentLabel = textedLabel;
    }

    // Apply custom user text overlays (textLayers) with font, weight/outline thickness
    const textLayers = Array.isArray(clip.textLayers) ? clip.textLayers : [];
    for (let ti = 0; ti < textLayers.length; ti++) {
      const tl = textLayers[ti];
      const txt = String(tl?.text || '').trim();
      if (!txt) continue;

      const rawStart = Math.max(0, Number(tl.startSec || 0));
      const hasCustomEnd = Number(tl.endSec || 0) > rawStart;
      const rawEnd = hasCustomEnd ? Number(tl.endSec) : clipDuration;
      const sSec = hasFreeze ? shiftOutputTime(rawStart, freezeWindows) : rawStart;
      const eSec = hasFreeze
        ? hasCustomEnd
          ? shiftOutputTime(rawEnd, freezeWindows)
          : totalOutDuration
        : rawEnd;
      const enableExpr = `between(t,${sSec.toFixed(2)},${eSec.toFixed(2)})`;

      const fontFile = resolveOverlayFont(tl.fontFamily, tl.fontWeight);
      const fontSize = Math.max(16, Math.min(140, Number(tl.fontSize || 34)));
      const weightBoost = Number(tl.fontWeight || 700) >= 800 && tl.fontFamily !== 'arial' ? 1 : 0;
      const borderW = Math.max(0, Math.min(12, Number(tl.borderW ?? 2) + weightBoost));
      const colorHex = String(tl.color || '#ffffff').replace('#', '0x');
      const bgHex = String(tl.bgColor || '#111827').replace('#', '0x');
      const bgOpacity = Math.max(0.05, Math.min(1, Number(tl.bgOpacity ?? 0.85)));
      const bgPadding = Math.max(4, Math.min(40, Math.round(Number(tl.bgPadding ?? 12))));
      const xPct = Math.max(3, Math.min(97, Number(tl.xPct ?? 50))) / 100;
      const yPct = Math.max(3, Math.min(97, Number(tl.yPct ?? 20))) / 100;

      const txtFileName = `txt_${ti}.txt`;
      await fs.writeFile(path.join(jobTempDir, txtFileName), txt, 'utf8');

      const txtOut = `v_txt_${ti}`;
      const boxPart = tl.bgEnabled ? `:box=1:boxcolor=${bgHex}@${bgOpacity.toFixed(2)}:boxborderw=${bgPadding}` : '';
      const borderPart = borderW > 0 ? `:bordercolor=black:borderw=${borderW}` : ':borderw=0';
      const xExpr = `max(16,min(w-text_w-16,w*${xPct.toFixed(3)}-text_w/2))`;
      const yExpr = `max(16,min(h-text_h-16,h*${yPct.toFixed(3)}-text_h/2))`;

      filters.push(
        `[${currentLabel}]drawtext=fontfile='${fontFile}':textfile='${txtFileName}':fontcolor=${colorHex}:fontsize=${fontSize}${borderPart}${boxPart}:line_spacing=8:x='${xExpr}':y='${yExpr}':enable='${enableExpr}'[${txtOut}]`,
      );
      currentLabel = txtOut;
    }

    // Apply burned-in ASS subtitles if enabled and present
    const subStyle = clip.subtitleStyle || { enabled: true };
    const rawSubs = Array.isArray(clip.subtitles) ? clip.subtitles : [];
    const subs = hasFreeze
      ? rawSubs.map((s) => ({
          ...s,
          start: Number(shiftOutputTime(s.start, freezeWindows).toFixed(2)),
          end: Number(shiftOutputTime(s.end, freezeWindows).toFixed(2)),
        }))
      : rawSubs;
    if (subStyle.enabled !== false && subs.length > 0) {
      const assText = buildAssContent({ subtitles: subs, subtitleStyle: subStyle });
      await fs.writeFile(path.join(jobTempDir, 'subs.ass'), assText, 'utf8');
      const subLabel = 'v_subs';
      // Relative filename with cwd=jobTempDir avoids Windows drive colon escaping issues in libass
      filters.push(`[${currentLabel}]ass=subs.ass[${subLabel}]`);
      currentLabel = subLabel;
    }

    filters.push(`[${currentLabel}]format=yuv420p[outv]`);

    const anyFreezeBannerAudio =
      hasFreeze &&
      freezeWindows.some((fw) => fw.entry.isVideoBanner && fw.entry.layer.useBannerAudio !== false && fw.entry.asset.hasAudio !== false);
    const hasOutAudio = project.hasAudio || anyFreezeBannerAudio;

    if (hasFreeze && hasOutAudio && parts.length > 0) {
      const aLabels = [];
      parts.forEach((p, idx) => {
        const outLbl = `a_p_${idx}`;
        if (p.type === 'seg') {
          const segDur = Math.max(0.04, p.end - p.start);
          if (project.hasAudio) {
            filters.push(`[0:a]atrim=${p.start.toFixed(3)}:${p.end.toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[${outLbl}]`);
          } else {
            filters.push(`aevalsrc=0:c=stereo:s=44100:d=${segDur.toFixed(3)}[${outLbl}]`);
          }
        } else {
          const { entry, dur } = p;
          if (entry.isVideoBanner && entry.layer.useBannerAudio !== false && entry.asset.hasAudio !== false) {
            const bSpeed = Math.max(0.5, Math.min(2, Number(entry.layer.speed || 1)));
            const tempo = Math.abs(bSpeed - 1) > 0.01 ? `atempo=${bSpeed.toFixed(3)},` : '';
            filters.push(`[${entry.inputIndex}:a]${tempo}atrim=0:${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[${outLbl}]`);
          } else {
            filters.push(`aevalsrc=0:c=stereo:s=44100:d=${dur.toFixed(3)}[${outLbl}]`);
          }
        }
        aLabels.push(`[${outLbl}]`);
      });
      filters.push(`${aLabels.join('')}concat=n=${parts.length}:v=0:a=1[outa]`);
    }

    args.push('-filter_complex', filters.join(';'));
    args.push('-map', '[outv]');
    if (hasFreeze && hasOutAudio && parts.length > 0) {
      args.push('-map', '[outa]');
      args.push('-c:a', 'aac', '-b:a', '160k', '-ar', '44100');
    } else if (project.hasAudio) {
      args.push('-map', '0:a:0?');
      args.push('-c:a', 'aac', '-b:a', '160k', '-ar', '44100');
    } else {
      args.push('-an');
    }
    args.push(
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '21',
      '-movflags', '+faststart',
      '-t', String(totalOutDuration),
      outPath,
    );

    await runFfmpeg(args, {
      cwd: jobTempDir,
      durationSec: totalOutDuration,
      onProgress,
    });

    const stat = await fs.stat(outPath);
    return {
      outFilename,
      outPath,
      outUrl: `/media/renders/${outFilename}`,
      sizeBytes: stat.size,
    };
  } finally {
    await fs.rm(jobTempDir, { recursive: true, force: true }).catch(() => {});
  }
}
