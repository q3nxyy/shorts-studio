import { BgVideo, Clip, PartnerCampaign, Preset, ReactionVideo, StudioSettings, StudioState } from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка HTTP ${res.status}`);
  return data as T;
}

export const api = {
  getState: () => request<StudioState>('/api/state'),

  uploadProject: async (file: File) => {
    const fd = new FormData();
    fd.append('video', file);
    return request<{ project: StudioState['projects'][0] }>('/api/projects/upload', {
      method: 'POST',
      body: fd,
    });
  },

  importFromUrl: (payload: { url: string; quality: string; startTime?: string; endTime?: string; target?: 'project' | 'bg-video' | 'reaction-video' }) =>
    request<{ job: StudioState['downloadJobs'][0] }>('/api/projects/import-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  uploadBgVideo: async (file: File, name?: string) => {
    const fd = new FormData();
    fd.append('video', file);
    if (name) fd.append('name', name);
    return request<{ bgVideo: BgVideo }>('/api/bg-videos/upload', {
      method: 'POST',
      body: fd,
    });
  },

  uploadReactionVideo: async (file: File, name?: string) => {
    const fd = new FormData();
    fd.append('video', file);
    if (name) fd.append('name', name);
    return request<{ reactionVideo: ReactionVideo }>('/api/reaction-videos/upload', {
      method: 'POST',
      body: fd,
    });
  },

  deleteReactionVideo: (id: string) => request<{ ok: boolean }>(`/api/reaction-videos/${id}`, { method: 'DELETE' }),

  generateBgVideo: (payload: {
    style:
      | 'spiral-rings'
      | 'multiply-rings'
      | 'web-weaver'
      | 'circle-layers'
      | 'ball-crusher'
      | 'wall-breaker'
      | 'pendulum-wave'
      | 'growing-ball'
      | 'polygon-escape'
      | 'laser-sweep';
    durationSec: number;
    speed: 'chill' | 'medium' | 'fast';
    paletteKey: 'neon' | 'fire' | 'emerald' | 'rainbow';
    withSound: boolean;
    title?: string;
  }) =>
    request<{ job: StudioState['downloadJobs'][0] }>('/api/bg-videos/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteBgVideo: (id: string) => request<{ ok: boolean }>(`/api/bg-videos/${id}`, { method: 'DELETE' }),

  createCampaign: (payload: Partial<PartnerCampaign>) =>
    request<{ campaign: PartnerCampaign }>('/api/campaigns', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateCampaign: (id: string, payload: Partial<PartnerCampaign>) =>
    request<{ campaign: PartnerCampaign }>(`/api/campaigns/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  activateCampaign: (id: string) =>
    request<{ campaign: PartnerCampaign }>(`/api/campaigns/${id}/activate`, { method: 'POST' }),

  applyCampaignAll: (id: string, projectId = '') =>
    request<{ ok: boolean; updatedCount: number }>(`/api/campaigns/${id}/apply-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId }),
    }),

  deleteCampaign: (id: string) => request<{ ok: boolean }>(`/api/campaigns/${id}`, { method: 'DELETE' }),

  deleteDownloadJob: (id: string) => request<{ ok: boolean }>(`/api/downloads/${id}`, { method: 'DELETE' }),

  deleteProject: (id: string) => request<{ ok: boolean }>(`/api/projects/${id}`, { method: 'DELETE' }),

  autoSlice: (
    projectId: string,
    payload: {
      mode: string;
      targetDurationSec: number;
      minDurationSec: number;
      maxDurationSec: number;
      maxClips: number;
      presetId: string;
      campaignId?: string;
      useActiveCampaign?: boolean;
      autoGenerateSubtitles: boolean;
      language: string;
      onlyRemaining?: boolean;
    },
  ) =>
    request<{ usedEngine: string; clips: Clip[] }>(`/api/projects/${projectId}/auto-slice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  createManualClip: (projectId: string, payload: { startSec: number; endSec: number; title?: string }) =>
    request<{ clip: Clip }>(`/api/projects/${projectId}/clips`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateClip: (clipId: string, patch: Partial<Clip>) =>
    request<{ clip: Clip }>(`/api/clips/${clipId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }),

  deleteClip: (clipId: string) => request<{ ok: boolean }>(`/api/clips/${clipId}`, { method: 'DELETE' }),

  generateSubtitles: (clipId: string, payload: { transcriptText?: string; language?: string }) =>
    request<{ engine: string; subtitles: Clip['subtitles']; clip: Clip }>(`/api/clips/${clipId}/auto-subtitles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  importSrt: (clipId: string, srtText: string) =>
    request<{ subtitles: Clip['subtitles']; clip: Clip }>(`/api/clips/${clipId}/import-srt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ srtText }),
    }),

  renderClip: (clipId: string) =>
    request<{ started: boolean }>(`/api/clips/${clipId}/render`, { method: 'POST' }),

  renderBatch: (clipIds: string[]) =>
    request<{ started: boolean; count: number }>('/api/clips/render-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clipIds }),
    }),

  uploadBanner: async (file: File, name?: string) => {
    const fd = new FormData();
    fd.append('banner', file);
    if (name) fd.append('name', name);
    return request<{ banner: StudioState['banners'][0] }>('/api/banners/upload', {
      method: 'POST',
      body: fd,
    });
  },

  deleteBanner: (id: string) => request<{ ok: boolean }>(`/api/banners/${id}`, { method: 'DELETE' }),

  savePreset: (payload: Omit<Preset, 'id'>) =>
    request<{ preset: Preset }>('/api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deletePreset: (id: string) => request<{ ok: boolean }>(`/api/presets/${id}`, { method: 'DELETE' }),

  publishClip: (payload: {
    clipId: string;
    platforms: string[];
    title: string;
    description: string;
    hashtags: string[] | string;
    privacyStatus: string;
    mode: 'now' | 'schedule' | 'export';
    scheduledAt?: string;
  }) =>
    request<{ job: StudioState['publishQueue'][0] }>('/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  runPublishJob: (jobId: string, exportOnly = false) =>
    request<{ job: StudioState['publishQueue'][0] }>(`/api/publish/${jobId}/run?exportOnly=${exportOnly ? '1' : '0'}`, {
      method: 'POST',
    }),

  deletePublishJob: (jobId: string) =>
    request<{ ok: boolean }>(`/api/publish/${jobId}`, { method: 'DELETE' }),

  updateSettings: (payload: Record<string, unknown>) =>
    request<{ settings: StudioSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
};
