import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Pause, Play, RotateCcw } from 'lucide-react';
import { BannerAsset, BannerLayer, BgVideo, Clip, OverlayFontId, Project, ReactionVideo } from '../types';

interface Props {
  project: Project | null;
  clip: Clip | null;
  banners: BannerAsset[];
  bgVideos: BgVideo[];
  reactionVideos: ReactionVideo[];
}

const FONT_CSS_MAP: Record<OverlayFontId, string> = {
  impact: 'Impact, "Arial Black", sans-serif',
  arial: 'Arial, Helvetica, sans-serif',
  bahnschrift: 'Bahnschrift, Arial, sans-serif',
  trebuchet: '"Trebuchet MS", sans-serif',
  georgia: 'Georgia, serif',
  comic: '"Comic Sans MS", cursive, sans-serif',
  consolas: 'Consolas, monospace',
};

interface PreviewFreezeWindow {
  layerId: string;
  freezeAt: number;
  dur: number;
  outStart: number;
  outEnd: number;
}

function buildPreviewFreezeTimeline(layers: BannerLayer[], bannersMap: Map<string, BannerAsset>, clipDuration: number) {
  const raw = layers
    .filter((l) => l.midrollFreeze && bannersMap.has(l.bannerId))
    .map((l) => {
      const asset = bannersMap.get(l.bannerId)!;
      const isVid = asset.mediaType === 'video' && !asset.url.toLowerCase().endsWith('.gif');
      const speed = Math.max(0.25, Math.min(4, Number(l.speed || 1)));
      const baseDur = isVid && asset.duration
        ? asset.duration / speed
        : l.endSec > l.startSec
        ? l.endSec - l.startSec
        : 3;
      return {
        layerId: l.id,
        freezeAt: Math.max(0.2, Math.min(clipDuration - 0.2, Number(l.startSec || 0))),
        dur: Math.max(0.5, Number(baseDur.toFixed(3))),
      };
    })
    .sort((a, b) => a.freezeAt - b.freezeAt);

  const freezeWindows: PreviewFreezeWindow[] = [];
  let acc = 0;
  let lastAt = 0;
  for (const item of raw) {
    const freezeAt = Math.max(lastAt, Math.min(clipDuration - 0.15, item.freezeAt));
    const outStart = Number((freezeAt + acc).toFixed(3));
    const outEnd = Number((outStart + item.dur).toFixed(3));
    freezeWindows.push({ ...item, freezeAt, outStart, outEnd });
    acc += item.dur;
    lastAt = Math.min(clipDuration - 0.15, freezeAt + 0.05);
  }
  return { freezeWindows, totalOutDuration: Number((clipDuration + acc).toFixed(3)) };
}

function shiftPreviewTime(srcSec: number, freezeWindows: PreviewFreezeWindow[]) {
  let shift = 0;
  for (const fw of freezeWindows) {
    if (srcSec >= fw.freezeAt) shift += fw.dur;
  }
  return Number((srcSec + shift).toFixed(3));
}

function mapPreviewOutputTime(outTime: number, freezeWindows: PreviewFreezeWindow[], clipDuration: number) {
  let passed = 0;
  for (const fw of freezeWindows) {
    if (outTime >= fw.outStart && outTime < fw.outEnd) {
      return { sourceRel: fw.freezeAt, activeFreeze: fw };
    }
    if (outTime >= fw.outEnd) passed += fw.dur;
  }
  return {
    sourceRel: Math.max(0, Math.min(clipDuration, outTime - passed)),
    activeFreeze: null as PreviewFreezeWindow | null,
  };
}

function BannerOverlayElement({
  layer,
  asset,
  localTime,
  playing,
}: {
  layer: BannerLayer;
  asset: BannerAsset;
  localTime: number;
  playing: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isVideo = asset.mediaType === 'video' && !asset.url.toLowerCase().endsWith('.gif');
  const speed = Math.max(0.25, Math.min(4, Number(layer.speed || 1)));
  const chromaEnabled = Boolean(layer.chromaKey?.enabled);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideo) return;
    v.playbackRate = speed;
    const expected = Math.max(0, localTime * speed);
    if (v.duration && Number.isFinite(v.duration)) {
      const targetTime = layer.loop ? expected % v.duration : Math.min(v.duration - 0.05, expected);
      if (Math.abs(v.currentTime - targetTime) > 0.25) {
        v.currentTime = Math.max(0, targetTime);
      }
    }
    if (playing && v.paused) {
      v.play().catch(() => {});
    } else if (!playing && !v.paused) {
      v.pause();
    }
  }, [playing, localTime, speed, isVideo, layer.loop]);

  // Live chromakey canvas rendering for video/image previews
  useEffect(() => {
    if (!chromaEnabled) return;
    let rafId = 0;
    const hex = (layer.chromaKey?.color || '#00ff00').replace('#', '').padEnd(6, '0');
    const keyR = parseInt(hex.slice(0, 2), 16);
    const keyG = parseInt(hex.slice(2, 4), 16);
    const keyB = parseInt(hex.slice(4, 6), 16);
    const maxDist = Math.max(25, Math.min(260, Number(layer.chromaKey?.similarity ?? 0.28) * 340));

    const drawFrame = () => {
      const canvas = canvasRef.current;
      const v = videoRef.current;
      if (canvas && v && v.readyState >= 2) {
        const w = Math.min(540, v.videoWidth || 540);
        const h = Math.round((w * (v.videoHeight || 240)) / Math.max(1, v.videoWidth || 540));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(v, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          const d = img.data;
          for (let i = 0; i < d.length; i += 4) {
            const dr = d[i] - keyR;
            const dg = d[i + 1] - keyG;
            const db = d[i + 2] - keyB;
            const dist = Math.sqrt(dr * dr + dg * dg + db * db);
            if (dist < maxDist) {
              d[i + 3] = 0;
            } else if (dist < maxDist + 30) {
              d[i + 3] = Math.round(((dist - maxDist) / 30) * 255);
            }
          }
          ctx.putImageData(img, 0, 0);
        }
      }
      rafId = requestAnimationFrame(drawFrame);
    };

    if (isVideo) {
      rafId = requestAnimationFrame(drawFrame);
    }
    return () => cancelAnimationFrame(rafId);
  }, [chromaEnabled, isVideo, layer.chromaKey?.color, layer.chromaKey?.similarity]);

  if (isVideo) {
    return (
      <>
        <video
          ref={videoRef}
          src={asset.url}
          muted={!(layer.midrollFreeze && layer.useBannerAudio)}
          loop={Boolean(layer.loop)}
          playsInline
          style={chromaEnabled ? { position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' } : undefined}
        />
        {chromaEnabled && <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', borderRadius: '0.35rem' }} />}
      </>
    );
  }

  return <img src={asset.url} alt={asset.name} />;
}

export function VerticalPreview({ project, clip, banners, bgVideos, reactionVideos }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const gameplayRef = useRef<HTMLVideoElement | null>(null);
  const reactionRef = useRef<HTMLVideoElement | null>(null);
  const [previewMode, setPreviewMode] = useState<'draft' | 'rendered'>('draft');
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [relativeTime, setRelativeTime] = useState(0);

  const bannersMap = useMemo(() => new Map(banners.map((b) => [b.id, b])), [banners]);
  const gameplayAsset = useMemo(
    () => (clip?.bgVideoId ? bgVideos.find((v) => v.id === clip.bgVideoId) || null : null),
    [clip?.bgVideoId, bgVideos],
  );
  const reactionAsset = useMemo(
    () => (clip?.reactionVideoId ? (reactionVideos || []).find((v) => v.id === clip.reactionVideoId) || null : null),
    [clip?.reactionVideoId, reactionVideos],
  );

  const clipDuration = clip ? Math.max(1, clip.endSec - clip.startSec) : 0;
  const showingRendered = previewMode === 'rendered' && clip?.status === 'ready' && Boolean(clip.outputUrl);

  const { freezeWindows, totalOutDuration } = useMemo(
    () => (clip ? buildPreviewFreezeTimeline(clip.bannerLayers || [], bannersMap, clipDuration) : { freezeWindows: [], totalOutDuration: 0 }),
    [clip?.bannerLayers, bannersMap, clipDuration],
  );
  const hasFreeze = !showingRendered && freezeWindows.length > 0;
  const timelineDuration = showingRendered
    ? Math.max(clipDuration, videoRef.current?.duration || totalOutDuration || clipDuration)
    : totalOutDuration;
  const freezeByLayerId = useMemo(() => new Map(freezeWindows.map((fw) => [fw.layerId, fw])), [freezeWindows]);
  const { sourceRel, activeFreeze } = useMemo(
    () => (hasFreeze ? mapPreviewOutputTime(relativeTime, freezeWindows, clipDuration) : { sourceRel: relativeTime, activeFreeze: null }),
    [hasFreeze, relativeTime, freezeWindows, clipDuration],
  );

  useEffect(() => {
    setPlaying(false);
    setRelativeTime(0);
    if (!clip) return;
    if (clip.status !== 'ready') setPreviewMode('draft');
    const v = videoRef.current;
    if (v && !showingRendered) {
      v.currentTime = clip.startSec;
    }
    if (bgVideoRef.current && !showingRendered) {
      bgVideoRef.current.currentTime = clip.startSec;
    }
    if (gameplayRef.current) {
      gameplayRef.current.pause();
      gameplayRef.current.currentTime = 0;
    }
    if (reactionRef.current) {
      reactionRef.current.pause();
      reactionRef.current.currentTime = 0;
    }
  }, [clip?.id, clip?.startSec, clip?.endSec, showingRendered]);

  // Master clock for live draft playback when freeze-frame banners pause source video
  useEffect(() => {
    if (!hasFreeze || !playing || timelineDuration <= 0) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setRelativeTime((prev) => {
        const next = prev + dt;
        return next >= timelineDuration ? 0 : next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [hasFreeze, playing, timelineDuration]);

  // Keep underlying main/bg/gameplay <video> paused cleanly on freeze frames
  useEffect(() => {
    if (!hasFreeze || !clip) return;
    const v = videoRef.current;
    const targetSrcTime = clip.startSec + sourceRel;
    if (activeFreeze || !playing) {
      if (v && !v.paused) v.pause();
      if (bgVideoRef.current && !bgVideoRef.current.paused) bgVideoRef.current.pause();
      if (gameplayRef.current && !gameplayRef.current.paused) gameplayRef.current.pause();
      if (reactionRef.current && !reactionRef.current.paused) reactionRef.current.pause();
      if (v && Math.abs(v.currentTime - targetSrcTime) > 0.12) v.currentTime = targetSrcTime;
      if (bgVideoRef.current && Math.abs(bgVideoRef.current.currentTime - targetSrcTime) > 0.12) {
        bgVideoRef.current.currentTime = targetSrcTime;
      }
      if (gameplayRef.current && gameplayAsset?.duration) {
        const gpTarget = sourceRel % gameplayAsset.duration;
        if (Math.abs(gameplayRef.current.currentTime - gpTarget) > 0.15) gameplayRef.current.currentTime = gpTarget;
      }
      if (reactionRef.current && reactionAsset?.durationSec) {
        const rxTarget = sourceRel % reactionAsset.durationSec;
        if (Math.abs(reactionRef.current.currentTime - rxTarget) > 0.15) reactionRef.current.currentTime = rxTarget;
      }
    } else if (playing) {
      if (v) {
        if (Math.abs(v.currentTime - targetSrcTime) > 0.28) v.currentTime = targetSrcTime;
        if (v.paused) v.play().catch(() => {});
      }
      if (bgVideoRef.current) {
        if (Math.abs(bgVideoRef.current.currentTime - targetSrcTime) > 0.28) bgVideoRef.current.currentTime = targetSrcTime;
        if (bgVideoRef.current.paused) bgVideoRef.current.play().catch(() => {});
      }
      if (gameplayRef.current) {
        if (gameplayAsset?.duration) {
          const gpTarget = sourceRel % gameplayAsset.duration;
          if (Math.abs(gameplayRef.current.currentTime - gpTarget) > 0.28) gameplayRef.current.currentTime = gpTarget;
        }
        if (gameplayRef.current.paused) gameplayRef.current.play().catch(() => {});
      }
      if (reactionRef.current) {
        if (reactionAsset?.durationSec) {
          const rxTarget = sourceRel % reactionAsset.durationSec;
          if (Math.abs(reactionRef.current.currentTime - rxTarget) > 0.28) reactionRef.current.currentTime = rxTarget;
        }
        if (reactionRef.current.paused) reactionRef.current.play().catch(() => {});
      }
    }
  }, [hasFreeze, activeFreeze, sourceRel, playing, clip?.startSec, gameplayAsset?.duration, reactionAsset?.durationSec]);

  const handleTimeUpdate = () => {
    const v = videoRef.current;
    if (!v || !clip || hasFreeze) return;
    if (showingRendered) {
      setRelativeTime(v.currentTime);
      return;
    }
    const rel = v.currentTime - clip.startSec;
    setRelativeTime(Math.max(0, rel));
    if (bgVideoRef.current && Math.abs(bgVideoRef.current.currentTime - v.currentTime) > 0.15) {
      bgVideoRef.current.currentTime = v.currentTime;
    }
    if (v.currentTime >= clip.endSec) {
      v.currentTime = clip.startSec;
      if (bgVideoRef.current) bgVideoRef.current.currentTime = clip.startSec;
    }
  };

  const togglePlay = async () => {
    const v = videoRef.current;
    if (!v || !clip) return;
    if (!playing) {
      if (relativeTime >= timelineDuration) setRelativeTime(0);
      if (!hasFreeze) {
        if (!showingRendered && (v.currentTime < clip.startSec || v.currentTime >= clip.endSec)) {
          v.currentTime = clip.startSec;
        }
        await v.play().catch(() => {});
        bgVideoRef.current?.play().catch(() => {});
        gameplayRef.current?.play().catch(() => {});
        reactionRef.current?.play().catch(() => {});
      }
      setPlaying(true);
    } else {
      v.pause();
      bgVideoRef.current?.pause();
      gameplayRef.current?.pause();
      reactionRef.current?.pause();
      setPlaying(false);
    }
  };

  const seekRelative = (nextRel: number) => {
    const v = videoRef.current;
    if (!v || !clip) return;
    setRelativeTime(nextRel);
    const mappedSrcRel = hasFreeze ? mapPreviewOutputTime(nextRel, freezeWindows, clipDuration).sourceRel : nextRel;
    const target = showingRendered ? nextRel : clip.startSec + mappedSrcRel;
    v.currentTime = target;
    if (bgVideoRef.current && !showingRendered) bgVideoRef.current.currentTime = target;
    if (gameplayRef.current && gameplayAsset?.duration) {
      gameplayRef.current.currentTime = mappedSrcRel % gameplayAsset.duration;
    }
    if (reactionRef.current && reactionAsset?.durationSec) {
      reactionRef.current.currentTime = mappedSrcRel % reactionAsset.durationSec;
    }
  };

  const activeSub = useMemo(() => {
    if (!clip || clip.subtitleStyle?.enabled === false) return null;
    if (hasFreeze) {
      return (
        clip.subtitles.find((s) => {
          const st = shiftPreviewTime(s.start, freezeWindows);
          const en = shiftPreviewTime(s.end, freezeWindows);
          return relativeTime >= st && relativeTime <= en;
        }) || null
      );
    }
    return clip.subtitles.find((s) => relativeTime >= s.start && relativeTime <= s.end) || null;
  }, [clip, relativeTime, hasFreeze, freezeWindows]);

  if (!project || !clip) {
    return (
      <div className="preview-stage">
        <div className="phone-frame" style={{ display: 'grid', placeItems: 'center', padding: '2rem', textAlign: 'center', color: '#9ca3af' }}>
          <div>
            <p style={{ fontWeight: 600, marginBottom: '0.4rem' }}>Превью 9:16</p>
            <p style={{ fontSize: '0.85rem' }}>Загрузите исходное видео слева и нажмите «Автонарезка», чтобы увидеть готовые шортсы.</p>
          </div>
        </div>
      </div>
    );
  }

  const videoSrc = showingRendered ? clip.outputUrl : project.videoUrl;
  const cta = clip.ctaBadge;
  const ctaVisible =
    !showingRendered &&
    cta?.enabled &&
    cta.text.trim() &&
    relativeTime >= (cta.startSec || 0) &&
    (cta.endSec <= cta.startSec || relativeTime <= cta.endSec);

  return (
    <div className="preview-stage">
      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
        <button
          type="button"
          className={`btn btn-sm ${previewMode === 'draft' ? 'btn-primary' : ''}`}
          onClick={() => setPreviewMode('draft')}
        >
          Live-черновик
        </button>
        <button
          type="button"
          className={`btn btn-sm ${previewMode === 'rendered' ? 'btn-primary' : ''}`}
          disabled={clip.status !== 'ready'}
          onClick={() => setPreviewMode('rendered')}
        >
          Готовый рендер {clip.status === 'ready' ? '✓' : ''}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${showSafeZones ? 'btn-accent2' : ''}`}
          onClick={() => setShowSafeZones((s) => !s)}
          title="Показать зоны кнопок YouTube Shorts / TikTok"
        >
          <Eye size={13} /> Safe Zones
        </button>
      </div>

      <div className="phone-frame">
        {showingRendered ? (
          <video
            ref={videoRef}
            src={videoSrc}
            className="phone-video-main center-crop"
            playsInline
            onTimeUpdate={handleTimeUpdate}
            onEnded={() => setPlaying(false)}
          />
        ) : (
          <>
            {clip.layoutMode === 'blur-fill' && (
              <video
                ref={bgVideoRef}
                src={videoSrc}
                className="phone-bg-blur"
                muted
                playsInline
              />
            )}
            {clip.layoutMode === 'split-screen' ? (
              <>
                <video
                  ref={videoRef}
                  src={videoSrc}
                  className="phone-split-top"
                  playsInline
                  onTimeUpdate={handleTimeUpdate}
                />
                {gameplayAsset ? (
                  <video
                    ref={gameplayRef}
                    src={gameplayAsset.url}
                    className="phone-split-bottom-video"
                    muted
                    loop
                    playsInline
                  />
                ) : (
                  <div className="phone-split-bottom" style={{ display: 'grid', placeItems: 'center', color: 'rgba(255,255,255,0.45)', fontSize: '0.75rem', padding: '1rem', textAlign: 'center' }}>
                    Слот для геймплея / залипалки (выберите видео в «Макет» или «Партнёрка»)
                  </div>
                )}
              </>
            ) : clip.layoutMode === 'reaction-split' ? (
              <>
                {reactionAsset ? (
                  <video
                    ref={reactionRef}
                    src={reactionAsset.url}
                    className="phone-reaction-top"
                    muted
                    loop
                    playsInline
                  />
                ) : (
                  <div className="phone-reaction-top-empty" style={{ display: 'grid', placeItems: 'center', color: 'rgba(255,255,255,0.45)', fontSize: '0.75rem', padding: '1rem', textAlign: 'center' }}>
                    Слот для видео-реакции (верх 40% — выберите реакционера в «Макет» или загрузите в «Партнёрка»)
                  </div>
                )}
                <video
                  ref={videoRef}
                  src={videoSrc}
                  className="phone-reaction-main-bottom"
                  playsInline
                  onTimeUpdate={handleTimeUpdate}
                />
              </>
            ) : (
              <video
                ref={videoRef}
                src={videoSrc}
                className={`phone-video-main ${clip.layoutMode}`}
                playsInline
                onTimeUpdate={handleTimeUpdate}
              />
            )}

            {/* Graphic banners */}
            {(clip.bannerLayers || []).map((layer) => {
              const asset = bannersMap.get(layer.bannerId);
              if (!asset) return null;
              const fw = freezeByLayerId.get(layer.id);
              const layerStart = fw ? fw.outStart : hasFreeze ? shiftPreviewTime(layer.startSec || 0, freezeWindows) : (layer.startSec || 0);
              const layerEnd = fw
                ? fw.outEnd
                : layer.endSec > (layer.startSec || 0)
                ? hasFreeze
                  ? shiftPreviewTime(layer.endSec, freezeWindows)
                  : layer.endSec
                : timelineDuration;
              if (relativeTime < layerStart || relativeTime > layerEnd) return null;
              return (
                <div
                  key={layer.id}
                  className="banner-overlay-item"
                  style={{
                    left: `${layer.xPct}%`,
                    top: `${layer.yPct}%`,
                    width: `${layer.widthPct}%`,
                    opacity: layer.opacity ?? 1,
                  }}
                >
                  <BannerOverlayElement
                    layer={layer}
                    asset={asset}
                    localTime={Math.max(0, relativeTime - layerStart)}
                    playing={playing}
                  />
                </div>
              );
            })}

            {/* CTA promo badge */}
            {ctaVisible && (
              <div
                className="cta-overlay"
                style={{
                  backgroundColor: cta.bgColor,
                  color: cta.textColor,
                  fontSize: `${(cta.fontSize / 1080) * 100}cqi`,
                  top: cta.position === 'top' ? '5.7%' : cta.position === 'center' ? '48%' : undefined,
                  bottom: cta.position === 'bottom' ? '13%' : undefined,
                }}
              >
                {cta.text}
              </div>
            )}

            {/* Custom screen text overlays */}
            {(clip.textLayers || []).map((tl) => {
              if (!tl.text?.trim()) return null;
              const rawStart = Math.max(0, tl.startSec || 0);
              const rawEnd = tl.endSec && tl.endSec > rawStart ? tl.endSec : clipDuration;
              const tlStart = hasFreeze ? shiftPreviewTime(rawStart, freezeWindows) : rawStart;
              const tlEnd = hasFreeze
                ? tl.endSec && tl.endSec > rawStart
                  ? shiftPreviewTime(rawEnd, freezeWindows)
                  : timelineDuration
                : rawEnd;
              if (relativeTime < tlStart || relativeTime > tlEnd) return null;
              const bwPx = Math.max(0, Number(tl.borderW ?? 0)) * 0.55;
              const shadowStr =
                bwPx > 0
                  ? `${-bwPx}px ${-bwPx}px 0 #000, ${bwPx}px ${-bwPx}px 0 #000, ${-bwPx}px ${bwPx}px 0 #000, ${bwPx}px ${bwPx}px 0 #000`
                  : 'none';
              const bgHexClean = (tl.bgColor || '#111827').replace('#', '').padEnd(6, '0');
              const bgR = parseInt(bgHexClean.slice(0, 2), 16) || 0;
              const bgG = parseInt(bgHexClean.slice(2, 4), 16) || 0;
              const bgB = parseInt(bgHexClean.slice(4, 6), 16) || 0;
              const bgAlpha = Math.max(0.05, Math.min(1, Number(tl.bgOpacity ?? 0.85)));
              const padCqi = ((Number(tl.bgPadding ?? 12)) / 1080) * 100;
              return (
                <div
                  key={tl.id}
                  className="text-overlay-item"
                  style={{
                    left: `${tl.xPct}%`,
                    top: `${tl.yPct}%`,
                    fontFamily: FONT_CSS_MAP[tl.fontFamily] || FONT_CSS_MAP.impact,
                    fontSize: `${((tl.fontSize || 34) / 1080) * 100}cqi`,
                    fontWeight: tl.fontWeight || 700,
                    color: tl.color || '#ffffff',
                    backgroundColor: tl.bgEnabled ? `rgba(${bgR}, ${bgG}, ${bgB}, ${bgAlpha})` : 'transparent',
                    padding: tl.bgEnabled ? `${padCqi * 0.85}cqi ${padCqi * 1.4}cqi` : undefined,
                    borderRadius: tl.bgEnabled ? `${Math.max(0.6, padCqi * 0.7)}cqi` : undefined,
                    textShadow: shadowStr,
                  }}
                >
                  {tl.text}
                </div>
              );
            })}

            {/* Live Subtitles */}
            {activeSub && (
              <div
                className={`subtitle-overlay ${clip.subtitleStyle?.preset || 'viral-yellow'}`}
                style={{
                  fontSize: `${((clip.subtitleStyle?.fontSize || 58) / 1080) * 100}cqi`,
                  top: clip.subtitleStyle?.position === 'top' ? '11%' : clip.subtitleStyle?.position === 'center' ? '46%' : undefined,
                  bottom: (clip.subtitleStyle?.position || 'bottom') === 'bottom' ? '14.5%' : undefined,
                  textTransform: clip.subtitleStyle?.uppercase ? 'uppercase' : 'none',
                }}
              >
                {activeSub.text}
              </div>
            )}
          </>
        )}

        {showSafeZones && (
          <div className="safe-zone-guide">
            <div className="safe-zone-right">Кнопки лайк/комм</div>
            <div className="safe-zone-bottom">Зона описания Shorts / TikTok</div>
          </div>
        )}
      </div>

      <div className="player-controls">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <button type="button" className="btn btn-sm btn-primary" onClick={togglePlay}>
            {playing ? <Pause size={15} /> : <Play size={15} />}
            {playing ? 'Пауза' : 'Смотреть'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-label="С начала"
            onClick={() => seekRelative(0)}
          >
            <RotateCcw size={14} />
          </button>
          <span style={{ marginInlineStart: 'auto', fontSize: '0.78rem', color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
            {activeFreeze ? '⏸ Стоп-кадр · ' : ''}
            {relativeTime.toFixed(1)}с / {timelineDuration.toFixed(1)}с
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={timelineDuration}
          step={0.1}
          value={Math.min(timelineDuration, relativeTime)}
          onChange={(e) => seekRelative(Number(e.target.value))}
          aria-label="Перемотка клипа"
        />
      </div>
    </div>
  );
}
