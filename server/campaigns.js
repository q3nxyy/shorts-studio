export const SAFE_ZONE_COORDS = {
  center: { xPct: 50, yPct: 50, widthPct: 70 },
  'split-seam': { xPct: 50, yPct: 58, widthPct: 82 },
  'bottom-safe': { xPct: 50, yPct: 78, widthPct: 78 },
  'top-safe': { xPct: 50, yPct: 14, widthPct: 78 },
};

export function computeFreezeDurationSec(bannerLayers = [], bannersById = new Map()) {
  let total = 0;
  for (const layer of bannerLayers || []) {
    if (!layer?.midrollFreeze) continue;
    const asset = bannersById.get(layer.bannerId);
    const speed = Math.max(0.25, Math.min(4, Number(layer.speed || 1)));
    const rawDur = asset?.duration
      ? asset.duration / speed
      : Number(layer.endSec || 0) > Number(layer.startSec || 0)
      ? Number(layer.endSec) - Number(layer.startSec)
      : 3;
    total += Math.max(0.5, rawDur);
  }
  return Number(total.toFixed(2));
}

export function resolveBgVideoId(preferredId, bgVideos = [], seedIndex = 0) {
  if (!bgVideos || bgVideos.length === 0) return '';
  if (preferredId === 'random' || !preferredId) {
    return bgVideos[seedIndex % bgVideos.length].id;
  }
  const found = bgVideos.find((v) => v.id === preferredId);
  return found ? found.id : bgVideos[seedIndex % bgVideos.length].id;
}

export function applyCampaignToClip(clip, campaign, bgVideos = [], seedIndex = 0, bannersById = new Map()) {
  if (!campaign) return clip;
  const rules = campaign.rules || {};
  const next = structuredClone(clip);
  const clipDur = Math.max(1, Number(next.duration || (next.endSec - next.startSec) || 30));

  next.campaignId = campaign.id;
  next.layoutMode = campaign.layoutMode || next.layoutMode || 'split-screen';
  if (next.layoutMode === 'split-screen') {
    next.bgVideoId = resolveBgVideoId(campaign.bgVideoId || 'random', bgVideos, seedIndex);
  }

  if (Array.isArray(campaign.bannerLayers)) {
    const builtLayers = [];
    for (const template of campaign.bannerLayers) {
      const asset = bannersById.get(template.bannerId);
      const speed = Math.max(0.5, Math.min(3, Number(template.speed || 1)));
      const rawDur = Number(asset?.duration || 0);
      const effDur = rawDur > 0 ? rawDur / speed : 5.5;

      if (rules.bannerScheduleMode === 'full-loop') {
        builtLayers.push({
          ...structuredClone(template),
          id: `${template.id || 'l'}-loop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          startSec: 0,
          endSec: 0,
          loop: true,
        });
      } else if (rules.bannerScheduleMode === 'playerok-midroll') {
        // Playerok Midroll rules:
        // Total output video >= 20s: place freeze at 10s-12s (always leaving >= 3s after banner)
        // Total output video < 20s: anywhere before last 3s
        const isFreeze = Boolean(template.midrollFreeze ?? true);
        const totalDur = clipDur + (isFreeze ? effDur : 0);
        let startSec = 10;
        if (totalDur >= 20 && clipDur > 13) {
          const maxBeforeTail = isFreeze ? clipDur - 3 : clipDur - 3 - effDur;
          startSec = Number(Math.min(12, Math.max(10, Math.min(maxBeforeTail, 11))).toFixed(2));
        } else {
          const avail = Math.max(1, isFreeze ? clipDur - 3 : clipDur - 3 - effDur);
          startSec = Math.max(0.5, Number((avail / 2).toFixed(2)));
        }
        builtLayers.push({
          ...structuredClone(template),
          id: `${template.id || 'l'}-midroll-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          startSec,
          endSec: Number((startSec + effDur).toFixed(2)),
          loop: false,
          midrollFreeze: isFreeze,
          useBannerAudio: true,
        });
      } else if (rules.bannerScheduleMode === 'by-duration') {
        if (clipDur < 120) {
          // < 2 minutes: 1 time right in the middle
          const startSec = Math.max(0, Number(((clipDur - effDur) / 2).toFixed(2)));
          const endSec = Number(Math.min(clipDur, startSec + effDur).toFixed(2));
          builtLayers.push({
            ...structuredClone(template),
            id: `${template.id || 'l'}-mid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            startSec,
            endSec,
            loop: false,
          });
        } else {
          // >= 2 minutes: 2 times at 0:30 and 1:30
          for (const mark of [30, 90]) {
            if (mark < clipDur - 1) {
              builtLayers.push({
                ...structuredClone(template),
                id: `${template.id || 'l'}-${mark}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
                startSec: mark,
                endSec: Number(Math.min(clipDur, mark + effDur).toFixed(2)),
                loop: false,
              });
            }
          }
        }
      } else {
        builtLayers.push({
          ...structuredClone(template),
          id: `${template.id || 'l'}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        });
      }
    }
    next.bannerLayers = builtLayers;
  }

  if (campaign.ctaBadge) {
    next.ctaBadge = structuredClone(campaign.ctaBadge);
  }
  if (campaign.subtitleStyle) {
    next.subtitleStyle = structuredClone(campaign.subtitleStyle);
  }

  // Append required description / ERID / hashtags without duplicating
  const meta = next.metadata || { title: next.title, description: '', hashtags: [] };
  let desc = String(meta.description || '').trim();
  if (rules.requiredDescriptionAppend?.trim() && !desc.includes(rules.requiredDescriptionAppend.trim())) {
    desc = desc ? `${desc}\n\n${rules.requiredDescriptionAppend.trim()}` : rules.requiredDescriptionAppend.trim();
  }
  if (rules.eridOrMarker?.trim() && !desc.includes(rules.eridOrMarker.trim())) {
    desc = desc ? `${desc}\n${rules.eridOrMarker.trim()}` : rules.eridOrMarker.trim();
  }

  const existingTags = Array.isArray(meta.hashtags) ? meta.hashtags : [];
  const reqTags = Array.isArray(rules.requiredHashtags) ? rules.requiredHashtags : [];
  const normalizedSet = new Set(existingTags.map((t) => (t.startsWith('#') ? t : `#${t}`)));
  for (const rt of reqTags) {
    if (rt?.trim()) normalizedSet.add(rt.trim().startsWith('#') ? rt.trim() : `#${rt.trim()}`);
  }

  next.metadata = {
    ...meta,
    description: desc,
    hashtags: [...normalizedSet],
  };

  return next;
}
