import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const STORAGE_DIR = process.env.SHORTS_STORAGE_DIR
  ? path.resolve(process.env.SHORTS_STORAGE_DIR)
  : path.join(ROOT_DIR, 'storage');
export const UPLOADS_DIR = path.join(STORAGE_DIR, 'uploads');
export const BG_VIDEOS_DIR = path.join(STORAGE_DIR, 'bg-videos');
export const REACTIONS_DIR = path.join(STORAGE_DIR, 'reactions');
export const BANNERS_DIR = path.join(STORAGE_DIR, 'banners');
export const RENDERS_DIR = path.join(STORAGE_DIR, 'renders');
export const EXPORTS_DIR = path.join(STORAGE_DIR, 'exports');
export const TEMP_DIR = path.join(STORAGE_DIR, 'temp');
const DB_PATH = path.join(STORAGE_DIR, 'db.json');

const DEFAULT_DB = {
  projects: [],
  downloadJobs: [],
  bgVideos: [],
  reactionVideos: [],
  banners: [],
  partnerCampaigns: [
    {
      id: 'campaign-default-split',
      name: 'Партнёрка: Сплит-скрин + Баннер на стыке',
      active: true,
      layoutMode: 'split-screen',
      bgVideoId: 'random',
      bannerLayers: [],
      ctaBadge: {
        enabled: true,
        text: 'ПРОМОКОД: BONUS — ССЫЛКА В ЗАКРЕПЕ',
        bgColor: '#ff2e63',
        textColor: '#ffffff',
        position: 'top',
        fontSize: 32,
        startSec: 0,
        endSec: 0,
      },
      subtitleStyle: {
        enabled: true,
        preset: 'viral-yellow',
        fontSize: 56,
        position: 'center',
        uppercase: true,
      },
      rules: {
        safeZone: 'split-seam',
        minClipDurationSec: 12,
        minBannerVisibleSec: 5,
        requiredDescriptionAppend: '🔗 Подробности и бонус в закреплённом комментарии!',
        requiredHashtags: ['#shorts', '#reels', '#tiktok'],
        eridOrMarker: '',
      },
    },
  ],
  presets: [
    {
      id: 'preset-podcast-blur',
      name: 'Подкаст + Нижний баннер',
      layoutMode: 'blur-fill',
      bannerLayers: [],
      ctaBadge: {
        enabled: true,
        text: 'ПРОМОКОД: SHORTS20 — СКИДКА 20%',
        bgColor: '#ff2e63',
        textColor: '#ffffff',
        position: 'bottom',
        fontSize: 34,
        startSec: 0,
        endSec: 0,
      },
      subtitleStyle: {
        enabled: true,
        preset: 'viral-yellow',
        fontSize: 58,
        position: 'bottom',
        uppercase: true,
      },
    },
    {
      id: 'preset-split-ad',
      name: 'Сплит-скрин 60/40 с рекламой',
      layoutMode: 'split-screen',
      bannerLayers: [],
      ctaBadge: {
        enabled: true,
        text: 'ССЫЛКА В ЗАКРЕПЕ',
        bgColor: '#00d4ff',
        textColor: '#09111a',
        position: 'top',
        fontSize: 32,
        startSec: 0,
        endSec: 0,
      },
      subtitleStyle: {
        enabled: true,
        preset: 'clean-white',
        fontSize: 54,
        position: 'center',
        uppercase: false,
      },
    },
  ],
  clips: [],
  publishQueue: [],
  settings: {
    geminiApiKey: '',
    openaiApiKey: '',
    publicBaseUrl: 'http://localhost:3001',
    youtube: {
      clientId: '',
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      channelTitle: '',
    },
    instagram: {
      appId: '',
      appSecret: '',
      accessToken: '',
      igUserId: '',
      username: '',
    },
    tiktok: {
      clientKey: '',
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
      expiresAt: 0,
      openId: '',
      displayName: '',
    },
  },
};

let dbCache = null;
let writeQueue = Promise.resolve();

export async function ensureStorageDirs() {
  await Promise.all([
    fs.mkdir(STORAGE_DIR, { recursive: true }),
    fs.mkdir(UPLOADS_DIR, { recursive: true }),
    fs.mkdir(BG_VIDEOS_DIR, { recursive: true }),
    fs.mkdir(REACTIONS_DIR, { recursive: true }),
    fs.mkdir(BANNERS_DIR, { recursive: true }),
    fs.mkdir(RENDERS_DIR, { recursive: true }),
    fs.mkdir(EXPORTS_DIR, { recursive: true }),
    fs.mkdir(TEMP_DIR, { recursive: true }),
  ]);
}

function applyBannerAndCampaignMigrations(db) {
  // Reset any stale rendering or downloading status after server restart
  if (Array.isArray(db.clips)) {
    for (const c of db.clips) {
      if (c.status === 'rendering') {
        c.status = 'draft';
        c.renderProgress = 0;
      }
    }
  }
  if (Array.isArray(db.downloadJobs)) {
    for (const dj of db.downloadJobs) {
      if (dj.status === 'downloading') {
        dj.status = 'error';
        dj.error = 'Прервано перезапуском сервера — нажмите удалить или запустите снова';
      }
    }
  }

  // Auto-configure NatriaVPN banner & campaign if uploaded
  const natriaBanner = (db.banners || []).find((b) => /natria/i.test(b.name || b.filename || ''));
  if (natriaBanner) {
    if (!natriaBanner.duration) natriaBanner.duration = 7.2;
    if (!natriaBanner.defaultLayer) {
      natriaBanner.defaultLayer = {
        xPct: 50,
        yPct: 50,
        widthPct: 70,
        opacity: 1,
        speed: 1.3,
        loop: false,
        chromaKey: { enabled: true, color: '#00ff00', similarity: 0.28, blend: 0.1 },
      };
    }

    db.partnerCampaigns = db.partnerCampaigns || [];
    if (!db.partnerCampaigns.some((c) => c.id === 'campaign-natriavpn')) {
      db.partnerCampaigns.forEach((c) => { c.active = false; });
      db.partnerCampaigns.unshift({
        id: 'campaign-natriavpn',
        name: 'NatriaVPN (правила партнёрки)',
        active: true,
        layoutMode: 'split-screen',
        bgVideoId: 'random',
        bannerLayers: [
          {
            id: 'natria-layer-default',
            bannerId: natriaBanner.id,
            xPct: 50,
            yPct: 50,
            widthPct: 70,
            opacity: 1,
            speed: 1.3,
            loop: false,
            chromaKey: { enabled: true, color: '#00ff00', similarity: 0.28, blend: 0.1 },
            startSec: 0,
            endSec: 0,
          },
        ],
        ctaBadge: {
          enabled: false,
          text: '',
          bgColor: '#ff2e63',
          textColor: '#ffffff',
          position: 'top',
          fontSize: 32,
          startSec: 0,
          endSec: 0,
        },
        subtitleStyle: {
          enabled: true,
          preset: 'viral-yellow',
          fontSize: 56,
          position: 'bottom',
          uppercase: true,
        },
        rules: {
          safeZone: 'center',
          bannerScheduleMode: 'by-duration',
          minClipDurationSec: 12,
          minBannerVisibleSec: 5,
          minBannerWidthPct: 25,
          requiredBannerSpeed: 1.3,
          requireChromaKey: true,
          requiredDescriptionAppend: '',
          requiredHashtags: ['#shorts', '#reels', '#tiktok'],
          eridOrMarker: '',
        },
      });
    }
  }

  // Auto-register & configure Playerok official banners & campaigns
  db.banners = db.banners || [];
  db.partnerCampaigns = db.partnerCampaigns || [];

  const playerokDefPath = path.join(BANNERS_DIR, 'playerok_default1.mp4');
  let playerokDefBanner = db.banners.find((b) => b.filename === 'playerok_default1.mp4');
  if (!playerokDefBanner && existsSync(playerokDefPath)) {
    playerokDefBanner = {
      id: 'banner-playerok-default1',
      name: 'Playerok — Стандартный баннер (default1.mp4)',
      filename: 'playerok_default1.mp4',
      filePath: playerokDefPath,
      url: '/media/banners/playerok_default1.mp4',
      mediaType: 'video',
      width: 2000,
      height: 1920,
      duration: 12.25,
      hasAudio: false,
      defaultLayer: {
        xPct: 50,
        yPct: 58,
        widthPct: 62,
        opacity: 1,
        speed: 1,
        loop: true,
        chromaKey: { enabled: true, color: '#510054', similarity: 0.18, blend: 0.08, despill: false },
      },
      createdAt: new Date().toISOString(),
    };
    db.banners.unshift(playerokDefBanner);
  }

  const playerokMidPath = path.join(BANNERS_DIR, 'playerok_midroll1.mp4');
  let playerokMidBanner = db.banners.find((b) => b.filename === 'playerok_midroll1.mp4');
  if (!playerokMidBanner && existsSync(playerokMidPath)) {
    playerokMidBanner = {
      id: 'banner-playerok-midroll1',
      name: 'Playerok — Мидролл с озвучкой (midroll1.mp4)',
      filename: 'playerok_midroll1.mp4',
      filePath: playerokMidPath,
      url: '/media/banners/playerok_midroll1.mp4',
      mediaType: 'video',
      width: 1080,
      height: 1920,
      duration: 3.18,
      hasAudio: true,
      defaultLayer: {
        xPct: 50,
        yPct: 50,
        widthPct: 100,
        opacity: 1,
        speed: 1,
        loop: false,
        midrollFreeze: true,
        useBannerAudio: true,
        chromaKey: { enabled: true, color: '#13ff08', similarity: 0.2, blend: 0.05, despill: false },
      },
      createdAt: new Date().toISOString(),
    };
    db.banners.unshift(playerokMidBanner);
  }

  if (playerokDefBanner && !db.partnerCampaigns.some((c) => c.id === 'campaign-playerok-standard')) {
    db.partnerCampaigns.unshift({
      id: 'campaign-playerok-standard',
      name: 'Playerok — Стандартный баннер (450₽/100к)',
      active: false,
      layoutMode: 'split-screen',
      bgVideoId: 'random',
      bannerLayers: [
        {
          id: 'playerok-std-layer',
          bannerId: playerokDefBanner.id,
          xPct: 50,
          yPct: 58,
          widthPct: 62,
          opacity: 1,
          speed: 1,
          loop: true,
          chromaKey: { enabled: true, color: '#510054', similarity: 0.18, blend: 0.08, despill: false },
          startSec: 0,
          endSec: 0,
        },
      ],
      ctaBadge: { enabled: false, text: '', bgColor: '#2563eb', textColor: '#ffffff', position: 'top', fontSize: 32, startSec: 0, endSec: 0 },
      subtitleStyle: { enabled: true, preset: 'viral-yellow', fontSize: 56, position: 'bottom', uppercase: true },
      rules: {
        safeZone: 'split-seam',
        bannerScheduleMode: 'full-loop',
        minClipDurationSec: 12,
        minBannerVisibleSec: 12,
        minBannerWidthPct: 55,
        minBannerAreaPct: 16.7,
        requiredBannerSpeed: 1,
        requireChromaKey: true,
        allowedPlatforms: ['tiktok', 'instagram'],
        requiredDescriptionAppend: '',
        requiredHashtags: ['#tiktok', '#reels'],
        eridOrMarker: '',
      },
    });
  }

  if (playerokMidBanner && !db.partnerCampaigns.some((c) => c.id === 'campaign-playerok-midroll')) {
    db.partnerCampaigns.unshift({
      id: 'campaign-playerok-midroll',
      name: 'Playerok — Мидролл с озвучкой (700₽/100к)',
      active: false,
      layoutMode: 'split-screen',
      bgVideoId: 'random',
      bannerLayers: [
        {
          id: 'playerok-mid-layer',
          bannerId: playerokMidBanner.id,
          xPct: 50,
          yPct: 50,
          widthPct: 100,
          opacity: 1,
          speed: 1,
          loop: false,
          midrollFreeze: true,
          useBannerAudio: true,
          chromaKey: { enabled: true, color: '#13ff08', similarity: 0.2, blend: 0.05, despill: false },
          startSec: 10,
          endSec: 13.18,
        },
      ],
      ctaBadge: { enabled: false, text: '', bgColor: '#2563eb', textColor: '#ffffff', position: 'top', fontSize: 32, startSec: 0, endSec: 0 },
      subtitleStyle: { enabled: true, preset: 'viral-yellow', fontSize: 56, position: 'bottom', uppercase: true },
      rules: {
        safeZone: 'center',
        bannerScheduleMode: 'playerok-midroll',
        minClipDurationSec: 12,
        minBannerVisibleSec: 3,
        minBannerWidthPct: 25,
        requiredBannerSpeed: 1,
        requireChromaKey: true,
        requireMidrollFreeze: true,
        allowedPlatforms: ['tiktok', 'instagram'],
        requiredDescriptionAppend: '',
        requiredHashtags: ['#tiktok', '#reels'],
        eridOrMarker: '',
      },
    });
  }
  return db;
}

function mergeDefaults(parsed) {
  return applyBannerAndCampaignMigrations({
    ...structuredClone(DEFAULT_DB),
    ...parsed,
    settings: {
      ...structuredClone(DEFAULT_DB.settings),
      ...(parsed?.settings || {}),
      youtube: { ...DEFAULT_DB.settings.youtube, ...(parsed?.settings?.youtube || {}) },
      instagram: { ...DEFAULT_DB.settings.instagram, ...(parsed?.settings?.instagram || {}) },
      tiktok: { ...DEFAULT_DB.settings.tiktok, ...(parsed?.settings?.tiktok || {}) },
    },
  });
}

export async function getDb() {
  if (dbCache) return dbCache;
  await ensureStorageDirs();
  try {
    const raw = await fs.readFile(DB_PATH, 'utf8');
    dbCache = mergeDefaults(JSON.parse(raw));
  } catch {
    dbCache = structuredClone(DEFAULT_DB);
    await saveDb(dbCache);
  }
  return dbCache;
}

async function writeDbFileAtomic(serialized) {
  await ensureStorageDirs();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, serialized, 'utf8');
  let renamed = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(tmpPath, DB_PATH);
      renamed = true;
      break;
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code) || attempt === 3) {
        break;
      }
      await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
    }
  }
  if (!renamed) {
    await fs.writeFile(DB_PATH, serialized, 'utf8');
    await fs.unlink(tmpPath).catch(() => {});
  }
}

export async function saveDb(nextDb = dbCache) {
  dbCache = nextDb;
  const runWrite = writeQueue
    .catch(() => {})
    .then(() => {
      const serialized = JSON.stringify(dbCache, null, 2);
      return writeDbFileAtomic(serialized);
    });
  writeQueue = runWrite;
  await runWrite;
  return dbCache;
}

export async function updateDb(mutator) {
  const db = await getDb();
  const result = await mutator(db);
  await saveDb(db);
  return result ?? db;
}
