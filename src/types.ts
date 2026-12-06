export type LayoutMode = 'blur-fill' | 'center-crop' | 'split-screen' | 'reaction-split';

export type OverlayFontId =
  | 'impact'
  | 'arial'
  | 'bahnschrift'
  | 'trebuchet'
  | 'georgia'
  | 'comic'
  | 'consolas';

export interface TextOverlayLayer {
  id: string;
  text: string;
  fontFamily: OverlayFontId;
  fontSize: number; // 16..120 (px на 1080x1920)
  fontWeight: number; // 400..900
  borderW: number; // 0..10 толщина обводки
  color: string;
  bgEnabled: boolean;
  bgColor: string;
  bgOpacity?: number; // 0.1..1
  bgPadding?: number; // 4..36
  xPct: number; // 3..97
  yPct: number; // 3..97
  startSec: number;
  endSec?: number | null;
}

export interface ReactionVideo {
  id: string;
  name: string;
  filename: string;
  url: string;
  durationSec: number;
  width: number;
  height: number;
  createdAt: string;
  sourceUrl?: string;
}
export type SubtitlePreset = 'viral-yellow' | 'clean-white' | 'neon-cyan' | 'box-dark';
export type PlatformId = 'youtube' | 'instagram' | 'tiktok';

export interface Project {
  id: string;
  name: string;
  filename: string;
  videoUrl: string;
  thumbUrl: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
  createdAt: string;
}

export interface BannerChromaKey {
  enabled: boolean;
  color: string;
  similarity: number;
  blend: number;
  despill?: boolean;
}

export interface BannerLayer {
  id: string;
  bannerId: string;
  xPct: number;
  yPct: number;
  widthPct: number;
  opacity: number;
  speed?: number;
  loop?: boolean;
  midrollFreeze?: boolean;
  useBannerAudio?: boolean;
  chromaKey?: BannerChromaKey;
  startSec: number;
  endSec: number;
}

export interface BannerAsset {
  id: string;
  name: string;
  filename: string;
  url: string;
  mediaType: 'image' | 'video';
  width: number;
  height: number;
  duration?: number;
  defaultLayer?: Partial<BannerLayer> | null;
  createdAt: string;
}

export interface CtaBadge {
  enabled: boolean;
  text: string;
  bgColor: string;
  textColor: string;
  position: 'top' | 'center' | 'bottom';
  fontSize: number;
  startSec: number;
  endSec: number;
}

export interface SubtitleStyle {
  enabled: boolean;
  preset: SubtitlePreset;
  fontSize: number;
  position: 'top' | 'center' | 'bottom';
  uppercase: boolean;
}

export interface SubtitleItem {
  start: number;
  end: number;
  text: string;
}

export interface ClipMetadata {
  title: string;
  description: string;
  hashtags: string[];
}

export interface BgVideo {
  id: string;
  name: string;
  filename: string;
  url: string;
  thumbUrl: string;
  duration: number;
  width: number;
  height: number;
  createdAt: string;
}

export interface PartnerRules {
  safeZone: 'center' | 'split-seam' | 'bottom-safe' | 'top-safe' | 'custom';
  bannerScheduleMode?: 'fixed' | 'by-duration' | 'full-loop' | 'playerok-midroll';
  minClipDurationSec: number;
  minBannerVisibleSec: number;
  minBannerWidthPct?: number;
  minBannerAreaPct?: number;
  requiredBannerSpeed?: number;
  requireChromaKey?: boolean;
  requireMidrollFreeze?: boolean;
  allowedPlatforms?: PlatformId[];
  requiredDescriptionAppend: string;
  requiredHashtags: string[];
  eridOrMarker: string;
}

export interface PartnerCampaign {
  id: string;
  name: string;
  active: boolean;
  layoutMode: LayoutMode;
  bgVideoId: string;
  bannerLayers: BannerLayer[];
  ctaBadge: CtaBadge;
  subtitleStyle: SubtitleStyle;
  rules: PartnerRules;
}

export interface Clip {
  id: string;
  projectId: string;
  campaignId?: string;
  bgVideoId?: string;
  reactionVideoId?: string;
  title: string;
  startSec: number;
  endSec: number;
  duration: number;
  score: number;
  reason: string;
  engine: string;
  layoutMode: LayoutMode;
  bannerLayers: BannerLayer[];
  textLayers?: TextOverlayLayer[];
  ctaBadge: CtaBadge;
  subtitleStyle: SubtitleStyle;
  subtitles: SubtitleItem[];
  metadata: ClipMetadata;
  status: 'draft' | 'rendering' | 'ready' | 'error';
  renderProgress: number;
  outputUrl: string;
  error: string;
  sizeBytes?: number;
  createdAt: string;
}

export interface Preset {
  id: string;
  name: string;
  layoutMode: LayoutMode;
  bgVideoId?: string;
  reactionVideoId?: string;
  bannerLayers: BannerLayer[];
  textLayers?: TextOverlayLayer[];
  ctaBadge: CtaBadge;
  subtitleStyle: SubtitleStyle;
}

export interface PublishJob {
  id: string;
  clipId: string;
  clipTitle: string;
  outputUrl: string;
  platforms: PlatformId[];
  title: string;
  description: string;
  hashtags: string[];
  privacyStatus: string;
  scheduledAt: string;
  status: 'queued' | 'scheduled' | 'publishing' | 'published' | 'partial' | 'failed' | 'exported';
  results: Record<string, { status: string; url?: string; error?: string; message?: string; updatedAt?: string }>;
  exportUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface StudioSettings {
  hasGeminiKey: boolean;
  hasOpenaiKey: boolean;
  publicBaseUrl: string;
  youtube: {
    clientId: string;
    hasClientSecret: boolean;
    connected: boolean;
    channelTitle: string;
  };
  instagram: {
    appId: string;
    hasAppSecret: boolean;
    igUserId: string;
    connected: boolean;
    username: string;
  };
  tiktok: {
    clientKey: string;
    hasClientSecret: boolean;
    connected: boolean;
    displayName: string;
  };
}

export interface DownloadJob {
  id: string;
  url: string;
  target?: 'project' | 'bg-video' | 'reaction-video';
  quality: string;
  startTime: string;
  endTime: string;
  status: 'downloading' | 'ready' | 'error';
  progress: number;
  title: string;
  error: string;
  projectId: string;
  createdAt: string;
}

export interface StudioState {
  projects: Project[];
  downloadJobs: DownloadJob[];
  bgVideos: BgVideo[];
  reactionVideos: ReactionVideo[];
  banners: BannerAsset[];
  partnerCampaigns: PartnerCampaign[];
  presets: Preset[];
  clips: Clip[];
  publishQueue: PublishJob[];
  settings: StudioSettings;
}
