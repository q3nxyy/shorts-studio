import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  Moon,
  Plus,
  Rocket,
  Scissors,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Subtitles,
  Sun,
  Trash2,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import { api } from './api';
import {
  BannerLayer,
  Clip,
  LayoutMode,
  OverlayFontId,
  PlatformId,
  StudioState,
  SubtitlePreset,
  TextOverlayLayer,
} from './types';
import { VerticalPreview } from './components/VerticalPreview';
import { SettingsDialog } from './components/SettingsDialog';
import { PartnerHub } from './components/PartnerHub';

type NavView = 'studio' | 'banners' | 'queue';
type InspectorTab = 'layout' | 'banners' | 'subtitles' | 'publish';

const EMPTY_STATE: StudioState = {
  projects: [],
  downloadJobs: [],
  bgVideos: [],
  reactionVideos: [],
  banners: [],
  partnerCampaigns: [],
  presets: [],
  clips: [],
  publishQueue: [],
  settings: {
    hasGeminiKey: false,
    hasOpenaiKey: false,
    publicBaseUrl: 'http://localhost:3001',
    youtube: { clientId: '', hasClientSecret: false, connected: false, channelTitle: '' },
    instagram: { appId: '', hasAppSecret: false, igUserId: '', connected: false, username: '' },
    tiktok: { clientKey: '', hasClientSecret: false, connected: false, displayName: '' },
  },
};

export default function App() {
  const [state, setState] = useState<StudioState>(EMPTY_STATE);
  const [view, setView] = useState<NavView>('studio');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('layout');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState<'auto' | 'dark' | 'light'>('dark');
  const [toast, setToast] = useState<string>('');
  const [dragging, setDragging] = useState(false);

  // Busy flags
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [importingUrl, setImportingUrl] = useState(false);
  const [importUrl, setImportUrl] = useState('');
  const [importQuality, setImportQuality] = useState('1080');
  const [importStart, setImportStart] = useState('');
  const [importEnd, setImportEnd] = useState('');
  const [slicing, setSlicing] = useState(false);
  const [subbing, setSubbing] = useState(false);

  // Auto-slice options
  const [sliceMode, setSliceMode] = useState<'hybrid' | 'peaks' | 'uniform' | 'ai'>('hybrid');
  const [targetSec, setTargetSec] = useState(35);
  const [maxClips, setMaxClips] = useState(4);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [useActiveCampaign, setUseActiveCampaign] = useState(true);
  const [autoSubsOnSlice, setAutoSubsOnSlice] = useState(true);
  const [language, setLanguage] = useState('ru');

  // Subtitle helpers
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [srtInput, setSrtInput] = useState('');

  // Publish form
  const [pubPlatforms, setPubPlatforms] = useState<PlatformId[]>(['youtube', 'instagram', 'tiktok']);
  const [pubPrivacy, setPubPrivacy] = useState('public');
  const [pubScheduleAt, setPubScheduleAt] = useState('');
  const [publishingNow, setPublishingNow] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bannerInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (theme === 'auto') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', theme);
    }
  }, [theme]);

  const refreshState = useCallback(async () => {
    try {
      const data = await api.getState();
      setState(data);
      if (!selectedProjectId && data.projects.length > 0) {
        setSelectedProjectId(data.projects[0].id);
      }
      if (!selectedPresetId && data.presets.length > 0) {
        setSelectedPresetId(data.presets[0].id);
      }
    } catch (err) {
      console.error(err);
    }
  }, [selectedProjectId, selectedPresetId]);

  useEffect(() => {
    refreshState();
  }, [refreshState]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'oauth-done') {
        refreshState();
        notify(`Аккаунт ${e.data.platform} успешно подключён!`);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [refreshState, notify]);

  const anyRendering = state.clips.some((c) => c.status === 'rendering');
  const anyPublishing = state.publishQueue.some((j) => j.status === 'publishing');
  const anyDownloading = (state.downloadJobs || []).some((j) => j.status === 'downloading');

  useEffect(() => {
    if (!anyRendering && !anyPublishing && !anyDownloading) return;
    const id = setInterval(() => {
      refreshState();
    }, 1500);
    return () => clearInterval(id);
  }, [anyRendering, anyPublishing, anyDownloading, refreshState]);

  const activeProject = useMemo(
    () => state.projects.find((p) => p.id === selectedProjectId) || state.projects[0] || null,
    [state.projects, selectedProjectId],
  );

  const projectClips = useMemo(
    () => (activeProject ? state.clips.filter((c) => c.projectId === activeProject.id) : []),
    [state.clips, activeProject],
  );

  const activeClip = useMemo(
    () => projectClips.find((c) => c.id === selectedClipId) || projectClips[0] || null,
    [projectClips, selectedClipId],
  );

  const handleUploadVideo = async (file: File | undefined) => {
    if (!file) return;
    setUploadingVideo(true);
    try {
      const { project } = await api.uploadProject(file);
      await refreshState();
      setSelectedProjectId(project.id);
      notify(`Загружено: ${project.name} (${project.duration}с)`);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleImportUrl = async () => {
    if (!importUrl.trim()) return;
    setImportingUrl(true);
    try {
      await api.importFromUrl({
        url: importUrl.trim(),
        quality: importQuality,
        startTime: importStart.trim(),
        endTime: importEnd.trim(),
      });
      setImportUrl('');
      setImportStart('');
      setImportEnd('');
      await refreshState();
      notify('Скачивание запущено (yt-dlp)...');
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setImportingUrl(false);
    }
  };

  const calcFreezeSec = (layers: BannerLayer[] = []) =>
    layers.reduce((acc, l) => {
      if (!l.midrollFreeze) return acc;
      const b = state.banners.find((x) => x.id === l.bannerId);
      const d = b?.duration ? b.duration / Math.max(0.25, Number(l.speed || 1)) : 3;
      return acc + Math.max(0.5, d);
    }, 0);

  const activeCampaign = useMemo(
    () => (state.partnerCampaigns || []).find((c) => c.active) || state.partnerCampaigns?.[0] || null,
    [state.partnerCampaigns],
  );

  const handleAutoSlice = async (onlyRemaining = false) => {
    if (!activeProject) return;
    setSlicing(true);
    try {
      const res = await api.autoSlice(activeProject.id, {
        mode: sliceMode,
        targetDurationSec: targetSec,
        minDurationSec: Math.max(8, Math.round(targetSec * 0.8)),
        maxDurationSec: targetSec,
        maxClips,
        presetId: selectedPresetId,
        useActiveCampaign,
        autoGenerateSubtitles: autoSubsOnSlice,
        language,
        onlyRemaining,
      });
      await refreshState();
      if (res.clips.length > 0) setSelectedClipId(res.clips[0].id);
      notify(`${onlyRemaining ? 'Дорезано' : 'Создано'} шортсов: ${res.clips.length} (движок: ${res.usedEngine})`);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setSlicing(false);
    }
  };

  const handleManualClip = async () => {
    if (!activeProject) return;
    const end = Math.min(activeProject.duration, 30);
    const { clip } = await api.createManualClip(activeProject.id, { startSec: 0, endSec: end });
    await refreshState();
    setSelectedClipId(clip.id);
    notify('Добавлен ручной клип');
  };

  const patchActiveClip = async (patch: Partial<Clip>) => {
    if (!activeClip) return;
    // Optimistic UI update
    setState((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => (c.id === activeClip.id ? { ...c, ...patch } : c)),
    }));
    try {
      const { clip } = await api.updateClip(activeClip.id, patch);
      setState((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (c.id === clip.id ? clip : c)),
      }));
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleUploadBanner = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { banner } = await api.uploadBanner(file);
      await refreshState();
      notify(`Баннер «${banner.name}» добавлен`);
      if (activeClip) {
        const nextLayer: BannerLayer = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          bannerId: banner.id,
          xPct: 50,
          yPct: activeClip.layoutMode === 'split-screen' ? 80 : 84,
          widthPct: 78,
          opacity: 1,
          startSec: 0,
          endSec: 0,
        };
        await patchActiveClip({ bannerLayers: [...(activeClip.bannerLayers || []), nextLayer] });
      }
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const buildLayerFromBanner = (bannerId: string): BannerLayer => {
    const asset = state.banners.find((b) => b.id === bannerId);
    const def = asset?.defaultLayer || {};
    const speed = def.speed ?? 1;
    const rawDur = Number(asset?.duration || 0);
    const clipDur = activeClip?.duration || 30;
    const effDur = rawDur / speed;
    const totalDur = clipDur + (def.midrollFreeze && rawDur > 0 ? effDur : 0);
    let startSec = def.startSec ?? 0;
    let endSec = def.endSec ?? 0;
    if (def.midrollFreeze && rawDur > 0 && activeClip) {
      startSec =
        totalDur >= 20 && clipDur > 13
          ? Number(Math.min(12, Math.max(10, Math.min(clipDur - 3, 11))).toFixed(2))
          : Math.max(0.5, Number((Math.max(1, clipDur - 3) / 2).toFixed(2)));
      endSec = Number((startSec + effDur).toFixed(2));
    } else if (rawDur > 0 && activeClip && def.xPct === 50 && def.yPct === 50 && !def.loop) {
      startSec = Math.max(0, Number(((clipDur - effDur) / 2).toFixed(2)));
      endSec = Number(Math.min(clipDur, startSec + effDur).toFixed(2));
    }
    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bannerId,
      xPct: def.xPct ?? 50,
      yPct: def.yPct ?? (activeClip?.layoutMode === 'split-screen' ? 80 : 84),
      widthPct: def.widthPct ?? 78,
      opacity: def.opacity ?? 1,
      speed,
      loop: def.loop ?? false,
      midrollFreeze: def.midrollFreeze ?? false,
      useBannerAudio: def.useBannerAudio ?? false,
      chromaKey: def.chromaKey ?? { enabled: false, color: '#00ff00', similarity: 0.28, blend: 0.1 },
      startSec,
      endSec,
    };
  };

  const handleAddBannerLayer = (bannerId: string) => {
    if (!activeClip || !bannerId) return;
    const nextLayer = buildLayerFromBanner(bannerId);
    patchActiveClip({ bannerLayers: [...(activeClip.bannerLayers || []), nextLayer] });
  };

  const handleGenerateSubtitles = async () => {
    if (!activeClip) return;
    setSubbing(true);
    try {
      const res = await api.generateSubtitles(activeClip.id, {
        transcriptText: transcriptDraft,
        language,
      });
      await refreshState();
      notify(`Субтитры сгенерированы (${res.engine}): ${res.subtitles.length} фраз`);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setSubbing(false);
    }
  };

  const handleRenderClip = async (clipId: string) => {
    try {
      await api.renderClip(clipId);
      await refreshState();
      notify('Рендер шортса запущен...');
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const handleBatchRender = async () => {
    const ids = projectClips.map((c) => c.id);
    if (ids.length === 0) return;
    await api.renderBatch(ids);
    await refreshState();
    notify(`Запущен пакетный рендер (${ids.length} клипов)`);
  };

  const handleSavePreset = async () => {
    if (!activeClip) return;
    const name = window.prompt('Название пресета интеграции:', `Пресет ${state.presets.length + 1}`);
    if (!name) return;
    await api.savePreset({
      name,
      layoutMode: activeClip.layoutMode,
      bgVideoId: activeClip.bgVideoId,
      reactionVideoId: activeClip.reactionVideoId,
      bannerLayers: activeClip.bannerLayers,
      textLayers: activeClip.textLayers || [],
      ctaBadge: activeClip.ctaBadge,
      subtitleStyle: activeClip.subtitleStyle,
    });
    await refreshState();
    notify(`Пресет «${name}» сохранён`);
  };

  const handleApplyPreset = (presetId: string) => {
    const preset = state.presets.find((p) => p.id === presetId);
    if (!preset || !activeClip) return;
    patchActiveClip({
      layoutMode: preset.layoutMode,
      bgVideoId: preset.bgVideoId || activeClip.bgVideoId,
      reactionVideoId: preset.reactionVideoId || activeClip.reactionVideoId,
      bannerLayers: structuredClone(preset.bannerLayers),
      textLayers: structuredClone(preset.textLayers || []),
      ctaBadge: structuredClone(preset.ctaBadge),
      subtitleStyle: structuredClone(preset.subtitleStyle),
    });
    notify(`Применён пресет «${preset.name}»`);
  };

  const handlePublish = async (mode: 'now' | 'schedule' | 'export') => {
    if (!activeClip) return;
    if (mode === 'schedule' && !pubScheduleAt) {
      notify('Выберите дату и время для планировщика');
      return;
    }
    if (pubPlatforms.length === 0) {
      notify('Выберите хотя бы одну платформу');
      return;
    }
    setPublishingNow(true);
    try {
      const res = await api.publishClip({
        clipId: activeClip.id,
        platforms: pubPlatforms,
        title: activeClip.metadata?.title || activeClip.title,
        description: activeClip.metadata?.description || '',
        hashtags: activeClip.metadata?.hashtags || [],
        privacyStatus: pubPrivacy,
        mode,
        scheduledAt: mode === 'schedule' ? new Date(pubScheduleAt).toISOString() : '',
      });
      await refreshState();
      notify(
        mode === 'export'
          ? 'Готовый экспорт-пак сохранён в storage/exports!'
          : mode === 'schedule'
          ? 'Публикация добавлена в расписание'
          : `Статус публикации: ${res.job.status}`,
      );
      setView('queue');
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setPublishingNow(false);
    }
  };

  const togglePlatform = (p: PlatformId) => {
    setPubPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  return (
    <div className="studio-shell">
      {/* Top Navigation */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge" aria-hidden="true">
            <Scissors size={14} />
          </div>
          <span>Shorts Studio</span>
        </div>

        <nav className="nav-tabs" aria-label="Разделы приложения">
          <button
            type="button"
            className={`nav-tab ${view === 'studio' ? 'active' : ''}`}
            onClick={() => setView('studio')}
          >
            <Film size={14} /> Студия
          </button>
          <button
            type="button"
            className={`nav-tab ${view === 'banners' ? 'active' : ''}`}
            onClick={() => setView('banners')}
          >
            <ShieldCheck size={14} /> Кампании и Библиотека ({state.banners.length}/{state.bgVideos.length})
          </button>
          <button
            type="button"
            className={`nav-tab ${view === 'queue' ? 'active' : ''}`}
            onClick={() => setView('queue')}
          >
            <Send size={14} /> Публикации ({state.publishQueue.length})
          </button>
        </nav>

        <div className="topbar-actions">
          {activeCampaign && (
            <span className="campaign-indicator" title="Активная партнёрская кампания">
              <span className="status-dot ok" aria-hidden="true" />
              {activeCampaign.name.split('—')[0].trim()}
            </span>
          )}
          <a
            href="/site/"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm"
            title="Открыть сайт, проверку SHA-256 и документы"
          >
            Сайт
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Переключить тему"
            aria-label="Переключить цветовую тему"
          >
            {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setSettingsOpen(true)}>
            <Settings size={15} /> API и Аккаунты
          </button>
        </div>
      </header>

      {/* Main Views */}
      {view === 'studio' && (
        <main className="workspace-grid">
          {/* LEFT PANEL: Source Videos + Auto-Slicer + Clips */}
          <section className="panel panel-left">
            <div className="panel-header">
              <h2 className="panel-title"><Film size={16} /> Исходники и Клипы</h2>
              {projectClips.length > 0 && (
                <button type="button" className="btn btn-sm btn-accent2" onClick={handleBatchRender}>
                  Рендер всех ({projectClips.length})
                </button>
              )}
            </div>

            <div className="scroll-pane">
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                hidden
                onChange={(e) => handleUploadVideo(e.target.files?.[0])}
              />
              <div
                className={`dropzone ${dragging ? 'dragging' : ''}`}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleUploadVideo(e.dataTransfer.files?.[0]);
                }}
              >
                <Upload size={22} />
                <strong style={{ fontSize: '0.86rem' }}>
                  {uploadingVideo ? 'Загрузка и анализ видео...' : 'Загрузить исходное видео'}
                </strong>
                <span style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                  Перетащите MP4/MOV/MKV или нажмите
                </span>
              </div>

              <div className="card">
                <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <Link2 size={15} /> Скачать по ссылке (YouTube / Twitch)
                </strong>
                <div className="field">
                  <input
                    type="url"
                    className="input"
                    placeholder="https://youtube.com/... или twitch.tv/videos/..."
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                  />
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label>С (опц. 01:10:00)</label>
                    <input className="input" placeholder="00:00" value={importStart} onChange={(e) => setImportStart(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>До (опц. 01:25:00)</label>
                    <input className="input" placeholder="15:00" value={importEnd} onChange={(e) => setImportEnd(e.target.value)} />
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  <select className="input" style={{ maxWidth: 110 }} value={importQuality} onChange={(e) => setImportQuality(e.target.value)}>
                    <option value="1080">1080p</option>
                    <option value="720">720p</option>
                    <option value="best">Макс.</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1 }}
                    disabled={importingUrl || !importUrl.trim()}
                    onClick={handleImportUrl}
                  >
                    <Download size={14} /> {importingUrl ? 'Старт...' : 'Скачать в студию'}
                  </button>
                </div>

                {(state.downloadJobs || []).slice(0, 3).map((dj) => (
                  <div key={dj.id} style={{ fontSize: '0.76rem', display: 'flex', flexDirection: 'column', gap: 3, borderTop: '1px solid var(--border)', paddingTop: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <span style={{ whiteSpace: 'nowrap', overflow: 'clip', textOverflow: 'ellipsis', fontWeight: 600, minWidth: 0, flex: 1 }}>
                        {dj.title}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <span className={`status-tag ${dj.status === 'ready' ? 'status-tag-ok' : dj.status === 'error' ? 'status-tag-err' : 'status-tag-warn'}`}>
                          <span className={`status-dot ${dj.status === 'ready' ? 'ok' : dj.status === 'error' ? 'err' : 'warn'}`} />
                          {dj.status === 'downloading' ? `${dj.progress}%` : dj.status === 'ready' ? 'Готово' : 'Ошибка'}
                        </span>
                        {dj.status !== 'downloading' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: '1px 5px' }}
                            onClick={() => api.deleteDownloadJob(dj.id).then(refreshState)}
                          >
                            <Trash2 size={11} />
                          </button>
                        )}
                      </div>
                    </div>
                    {dj.status === 'downloading' && <progress max={100} value={dj.progress || 5} />}
                    {dj.error && <span style={{ color: '#f87171' }}>{dj.error}</span>}
                  </div>
                ))}
              </div>

              {state.projects.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  <span className="field-label">Проекты ({state.projects.length})</span>
                  {state.projects.map((p) => (
                    <div
                      key={p.id}
                      className={`list-item ${activeProject?.id === p.id ? 'selected' : ''}`}
                      onClick={() => setSelectedProjectId(p.id)}
                    >
                      <img
                        src={p.thumbUrl}
                        alt=""
                        style={{ width: 52, height: 32, objectFit: 'cover', borderRadius: 6, background: '#000' }}
                        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                      />
                      <div className="list-item-main">
                        <div className="list-item-title">{p.name}</div>
                        <div className="list-item-meta">
                          <span>{p.duration}с</span>
                          <span>{p.width}×{p.height}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label="Удалить проект"
                        onClick={(e) => {
                          e.stopPropagation();
                          api.deleteProject(p.id).then(refreshState);
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {activeProject && (
                <div className="card">
                  <strong style={{ fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <Sparkles size={15} /> Автонарезка на Шортсы
                  </strong>
                  <div className="field">
                    <label>Режим поиска моментов</label>
                    <select className="input" value={sliceMode} onChange={(e) => setSliceMode(e.target.value as typeof sliceMode)}>
                      <option value="hybrid">Гибридный (AI если есть ключ, иначе аудио-пики)</option>
                      <option value="peaks">Локальный: аудио-пики + паузы</option>
                      <option value="uniform">Локальный: равными интервалами</option>
                      <option value="ai">Только Gemini AI</option>
                    </select>
                  </div>
                  <div className="field-grid">
                    <div className="field">
                      <label>Итого длина (сек)</label>
                      <input type="number" className="input" min={10} max={60} value={targetSec} onChange={(e) => setTargetSec(Number(e.target.value))} />
                    </div>
                    <div className="field">
                      <label>Макс. клипов</label>
                      <input type="number" className="input" min={1} max={15} value={maxClips} onChange={(e) => setMaxClips(Number(e.target.value))} />
                    </div>
                  </div>
                  {(() => {
                    const camp = useActiveCampaign ? activeCampaign : null;
                    const preset = state.presets.find((p) => p.id === selectedPresetId);
                    const fz = calcFreezeSec((camp ? camp.bannerLayers : preset?.bannerLayers) || []);
                    if (fz <= 0) return null;
                    const srcLen = Math.max(8, Number((targetSec - fz).toFixed(1)));
                    return (
                      <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                        Стоп-кадр баннера: +{fz.toFixed(1)}с → отрезок видео ~{srcLen}с, итоговый ролик ≤ {targetSec}с
                      </div>
                    );
                  })()}
                  <div className="field">
                    <label>Пресет баннера и оформления</label>
                    <select className="input" value={selectedPresetId} onChange={(e) => setSelectedPresetId(e.target.value)}>
                      {state.presets.map((pr) => (
                        <option key={pr.id} value={pr.id}>{pr.name}</option>
                      ))}
                    </select>
                  </div>
                  <label className="check-row">
                    <input type="checkbox" checked={useActiveCampaign} onChange={(e) => setUseActiveCampaign(e.target.checked)} />
                    <span>Авто-вставка активной партнёрки{activeCampaign ? ` («${activeCampaign.name}»)` : ''}</span>
                  </label>
                  <label className="check-row">
                    <input type="checkbox" checked={autoSubsOnSlice} onChange={(e) => setAutoSubsOnSlice(e.target.checked)} />
                    <span>Сразу создать автосубтитры</span>
                  </label>
                  <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={slicing} onClick={() => handleAutoSlice(false)}>
                      <Wand2 size={15} /> {slicing ? 'Анализ...' : 'Нарезать'}
                    </button>
                    {(() => {
                      const maxCoveredEnd = projectClips.reduce((m, c) => Math.max(m, c.endSec || 0), 0);
                      const remSec = Math.max(0, activeProject.duration - maxCoveredEnd);
                      if (projectClips.length === 0 || remSec < 8) return null;
                      return (
                        <button
                          type="button"
                          className="btn"
                          style={{ flex: '1 1 100%' }}
                          disabled={slicing}
                          onClick={() => handleAutoSlice(true)}
                          title={`Нарезать оставшуюся часть видео с ${maxCoveredEnd.toFixed(1)}с до ${activeProject.duration.toFixed(1)}с`}
                        >
                          <Wand2 size={14} /> Дорезать остаток ({Math.round(remSec)}с)
                        </button>
                      );
                    })()}
                    <button type="button" className="btn" onClick={handleManualClip} title="Добавить отрезок вручную">
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
              )}

              {projectClips.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  <span className="field-label">Нарезанные шортсы ({projectClips.length})</span>
                  {projectClips.map((c) => (
                    <div
                      key={c.id}
                      className={`list-item ${activeClip?.id === c.id ? 'selected' : ''}`}
                      onClick={() => setSelectedClipId(c.id)}
                    >
                      <div className="list-item-main">
                        <div className="list-item-title">{c.title}</div>
                        <div className="list-item-meta">
                          {(() => {
                            const fz = calcFreezeSec(c.bannerLayers || []);
                            const totalDur = Number((c.duration + fz).toFixed(1));
                            return (
                              <span>
                                {c.startSec}с – {c.endSec}с ({fz > 0 ? `итог ${totalDur}с с баннером` : `${c.duration}с`})
                              </span>
                            );
                          })()}
                          <span>Оценка {c.score}</span>
                          {c.status === 'ready' && (
                            <span className="status-tag status-tag-ok">
                              <span className="status-dot ok" /> Готов
                            </span>
                          )}
                          {c.status === 'rendering' && (
                            <span className="status-tag status-tag-warn">
                              <span className="status-dot warn" /> {c.renderProgress}%
                            </span>
                          )}
                          {c.status === 'error' && (
                            <span className="status-tag status-tag-err">
                              <span className="status-dot err" /> Ошибка
                            </span>
                          )}
                        </div>
                        {c.status === 'rendering' && (
                          <progress max={100} value={c.renderProgress || 10} style={{ marginTop: 4 }} />
                        )}
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label="Удалить клип"
                        onClick={(e) => {
                          e.stopPropagation();
                          api.deleteClip(c.id).then(refreshState);
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* CENTER PANEL: 9:16 Live Preview */}
          <section className="panel panel-center">
            <div className="panel-header">
              <h2 className="panel-title">Предпросмотр 9:16 (1080×1920)</h2>
              {activeClip && (
                <div style={{ display: 'flex', gap: '0.45rem' }}>
                  {activeClip.status === 'ready' && activeClip.outputUrl && (
                    <a className="btn btn-sm" href={activeClip.outputUrl} download={`${activeClip.title}.mp4`}>
                      <Download size={14} /> MP4
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={activeClip.status === 'rendering'}
                    onClick={() => handleRenderClip(activeClip.id)}
                  >
                    <Rocket size={14} /> {activeClip.status === 'rendering' ? `Рендер ${activeClip.renderProgress}%` : 'Рендер FFmpeg'}
                  </button>
                </div>
              )}
            </div>

            <VerticalPreview
              project={activeProject}
              clip={activeClip}
              banners={state.banners}
              bgVideos={state.bgVideos}
              reactionVideos={state.reactionVideos || []}
            />
          </section>

          {/* RIGHT PANEL: Inspector (Layout / Banners / Subtitles / Publish) */}
          <section className="panel panel-right">
            <div className="inspector-tabs">
              <button type="button" className={`inspector-tab ${inspectorTab === 'layout' ? 'active' : ''}`} onClick={() => setInspectorTab('layout')}>
                <Layers size={14} /> Макет
              </button>
              <button type="button" className={`inspector-tab ${inspectorTab === 'banners' ? 'active' : ''}`} onClick={() => setInspectorTab('banners')}>
                <ImageIcon size={14} /> Баннеры
              </button>
              <button type="button" className={`inspector-tab ${inspectorTab === 'subtitles' ? 'active' : ''}`} onClick={() => setInspectorTab('subtitles')}>
                <Type size={14} /> Текст / Плашки
              </button>
              <button type="button" className={`inspector-tab ${inspectorTab === 'publish' ? 'active' : ''}`} onClick={() => setInspectorTab('publish')}>
                <Send size={14} /> Постинг
              </button>
            </div>

            <div className="scroll-pane">
              {!activeClip ? (
                <p style={{ color: 'var(--muted)', fontSize: '0.86rem' }}>
                  Выберите или нарежьте клип слева, чтобы настроить баннеры, субтитры и публикацию.
                </p>
              ) : (
                <>
                  {inspectorTab === 'layout' && (
                    <>
                      <div className="card">
                        <div className="field">
                          <label>Название клипа</label>
                          <input
                            className="input"
                            value={activeClip.title}
                            onChange={(e) => patchActiveClip({ title: e.target.value })}
                          />
                        </div>
                        <div className="field-grid">
                          <div className="field">
                            <label>Начало (сек)</label>
                            <input
                              type="number"
                              step={0.5}
                              min={0}
                              max={Math.max(0, activeClip.endSec - 2)}
                              className="input"
                              value={activeClip.startSec}
                              onChange={(e) => patchActiveClip({ startSec: Number(e.target.value) })}
                            />
                          </div>
                          <div className="field">
                            <label>Конец (сек)</label>
                            <input
                              type="number"
                              step={0.5}
                              min={activeClip.startSec + 2}
                              max={activeProject?.duration || 9999}
                              className="input"
                              value={activeClip.endSec}
                              onChange={(e) => patchActiveClip({ endSec: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                        <div className="field">
                          <label>Компоновка кадра 9:16</label>
                          <select
                            className="input"
                            value={activeClip.layoutMode}
                            onChange={(e) => patchActiveClip({ layoutMode: e.target.value as LayoutMode })}
                          >
                            <option value="blur-fill">Размытый фон + кадр по центру</option>
                            <option value="center-crop">Полный экран 9:16 (центр-кроп)</option>
                            <option value="split-screen">Сплит-скрин 60/40 (сверху ролик, снизу геймплей/залипалка)</option>
                            <option value="reaction-split">Реакция сверху 40% + видео снизу 60% (анти-бан)</option>
                          </select>
                        </div>
                        {activeClip.layoutMode === 'split-screen' && (
                          <div className="field">
                            <label>Видео снизу (геймплей / залипалка)</label>
                            <select
                              className="input"
                              value={activeClip.bgVideoId || ''}
                              onChange={(e) => patchActiveClip({ bgVideoId: e.target.value })}
                            >
                              <option value="">Без залипалки (размытый фон)</option>
                              {state.bgVideos.map((v) => (
                                <option key={v.id} value={v.id}>{v.name} ({v.duration}с)</option>
                              ))}
                            </select>
                          </div>
                        )}
                        {activeClip.layoutMode === 'reaction-split' && (
                          <div className="field">
                            <label>Видео-реакция сверху (верхние 40%)</label>
                            <select
                              className="input"
                              value={activeClip.reactionVideoId || ''}
                              onChange={(e) => patchActiveClip({ reactionVideoId: e.target.value })}
                            >
                              <option value="">Без реакции (размытый фон сверху)</option>
                              {(state.reactionVideos || []).map((rv) => (
                                <option key={rv.id} value={rv.id}>{rv.name} ({rv.durationSec}с)</option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                          Причина выбора: {activeClip.reason}
                        </div>
                      </div>

                      {activeCampaign && (
                        <div className="card">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong style={{ fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: 5 }}>
                              <ShieldCheck size={15} /> Проверка правил партнёрки
                            </strong>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => api.applyCampaignAll(activeCampaign.id, activeProject?.id || '').then(refreshState)}
                            >
                              Применить
                            </button>
                          </div>
                          <div style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <div>
                              {activeClip.duration >= (activeCampaign.rules?.minClipDurationSec || 0) ? '✅' : '⚠️'} Длительность: {activeClip.duration}с (мин. {activeCampaign.rules?.minClipDurationSec || 0}с)
                            </div>
                            <div>
                              {activeClip.bannerLayers.length > 0 ? '✅' : '⚠️'} Баннер партнёра: {activeClip.bannerLayers.length > 0 ? `${activeClip.bannerLayers.length} слой(я)` : 'не добавлен'}
                            </div>
                            {activeCampaign.rules?.safeZone === 'center' && activeClip.bannerLayers[0] && (
                              <div>
                                {activeClip.bannerLayers[0].xPct === 50 && activeClip.bannerLayers[0].yPct === 50 ? '✅' : '⚠️'} Позиция: центр экрана ({activeClip.bannerLayers[0].xPct}%, {activeClip.bannerLayers[0].yPct}%)
                              </div>
                            )}
                            {(activeCampaign.rules?.minBannerWidthPct || 0) > 0 && activeClip.bannerLayers[0] && (
                              <div>
                                {activeClip.bannerLayers[0].widthPct >= (activeCampaign.rules?.minBannerWidthPct || 25) ? '✅' : '⚠️'} Масштаб баннера: {activeClip.bannerLayers[0].widthPct}% (мин. {activeCampaign.rules?.minBannerWidthPct}%)
                              </div>
                            )}
                            {(activeCampaign.rules?.requiredBannerSpeed || 1) > 1 && activeClip.bannerLayers[0] && (
                              <div>
                                {(activeClip.bannerLayers[0].speed || 1) >= (activeCampaign.rules?.requiredBannerSpeed || 1.3) ? '✅' : '⚠️'} Скорость баннера: {activeClip.bannerLayers[0].speed || 1}x (нужно {activeCampaign.rules?.requiredBannerSpeed}x)
                              </div>
                            )}
                            {activeCampaign.rules?.requireChromaKey && activeClip.bannerLayers[0] && (
                              <div>
                                {activeCampaign.bannerLayers[0] && activeClip.bannerLayers[0].chromaKey?.enabled ? '✅' : '⚠️'} Хромакей удалён
                              </div>
                            )}
                            {activeCampaign.rules?.bannerScheduleMode === 'full-loop' && activeClip.bannerLayers[0] && (
                              <div>
                                {activeClip.bannerLayers[0].loop && (activeClip.bannerLayers[0].opacity ?? 1) >= 0.99 ? '✅' : '⚠️'} Зациклен на весь ролик, без затемнения
                              </div>
                            )}
                            {activeCampaign.rules?.requireMidrollFreeze && activeClip.bannerLayers[0] && (
                              <div>
                                {activeClip.bannerLayers[0].midrollFreeze ? '✅' : '⚠️'} Мидролл: заморозка кадра + звук ({activeClip.bannerLayers[0].startSec}с)
                              </div>
                            )}
                            {activeCampaign.rules?.allowedPlatforms && (
                              <div style={{ color: 'var(--muted)' }}>
                                Площадки по регламенту: {activeCampaign.rules.allowedPlatforms.join(', ')}
                              </div>
                            )}
                            {activeCampaign.layoutMode === 'split-screen' && (
                              <div>
                                {activeClip.bgVideoId ? '✅' : '⚠️'} Залипалка снизу: {activeClip.bgVideoId ? 'подключена' : 'не выбрана'}
                              </div>
                            )}
                            {activeCampaign.rules?.requiredDescriptionAppend && (
                              <div>
                                {(activeClip.metadata?.description || '').includes(activeCampaign.rules.requiredDescriptionAppend.trim()) ? '✅' : '⚠️'} Обязательный текст в описании
                              </div>
                            )}
                            {(activeCampaign.rules?.requiredHashtags || []).length > 0 && (
                              <div>
                                {activeCampaign.rules.requiredHashtags.every((t) => (activeClip.metadata?.hashtags || []).includes(t)) ? '✅' : '⚠️'} Обязательные хэштеги
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="card">
                        <strong style={{ fontSize: '0.86rem' }}>Пресеты оформления</strong>
                        <div className="field">
                          <label>Применить готовый пресет к этому клипу</label>
                          <select className="input" defaultValue="" onChange={(e) => e.target.value && handleApplyPreset(e.target.value)}>
                            <option value="" disabled>Выберите пресет...</option>
                            {state.presets.map((pr) => (
                              <option key={pr.id} value={pr.id}>{pr.name}</option>
                            ))}
                          </select>
                        </div>
                        <button type="button" className="btn btn-sm" onClick={handleSavePreset}>
                          Сохранить текущие настройки как пресет
                        </button>
                      </div>

                      {activeClip.error && (
                        <div className="card" style={{ borderColor: '#ef4444' }}>
                          <strong style={{ color: '#f87171', fontSize: '0.84rem' }}>Ошибка рендера</strong>
                          <span style={{ fontSize: '0.78rem' }}>{activeClip.error}</span>
                        </div>
                      )}
                    </>
                  )}

                  {inspectorTab === 'banners' && (
                    <>
                      <input
                        ref={bannerInputRef}
                        type="file"
                        accept="image/*,video/*,.gif"
                        hidden
                        onChange={(e) => handleUploadBanner(e.target.files?.[0])}
                      />
                      <div className="card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ fontSize: '0.88rem' }}>Графические баннеры (PNG/GIF/MP4)</strong>
                          <button type="button" className="btn btn-sm btn-primary" onClick={() => bannerInputRef.current?.click()}>
                            <Upload size={13} /> Загрузить
                          </button>
                        </div>
                        {state.banners.length > 0 && (
                          <div className="field">
                            <label>Добавить из загруженных на этот клип</label>
                            <select className="input" value="" onChange={(e) => handleAddBannerLayer(e.target.value)}>
                              <option value="">+ Выбрать баннер...</option>
                              {state.banners.map((b) => (
                                <option key={b.id} value={b.id}>{b.name}</option>
                              ))}
                            </select>
                          </div>
                        )}

                        {(activeClip.bannerLayers || []).map((layer, idx) => {
                          const asset = state.banners.find((b) => b.id === layer.bannerId);
                          const updateLayer = (patch: Partial<BannerLayer>) => {
                            const next = activeClip.bannerLayers.map((l) => (l.id === layer.id ? { ...l, ...patch } : l));
                            patchActiveClip({ bannerLayers: next });
                          };
                          return (
                            <div key={layer.id} className="card" style={{ background: 'var(--surface)' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                                  Слой #{idx + 1}: {asset?.name || 'Баннер'}
                                </span>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => patchActiveClip({ bannerLayers: activeClip.bannerLayers.filter((l) => l.id !== layer.id) })}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                              <div className="field-grid">
                                <div className="field">
                                  <label>Позиция X: {layer.xPct}%</label>
                                  <input type="range" min={10} max={90} value={layer.xPct} onChange={(e) => updateLayer({ xPct: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Позиция Y: {layer.yPct}%</label>
                                  <input type="range" min={8} max={92} value={layer.yPct} onChange={(e) => updateLayer({ yPct: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Ширина: {layer.widthPct}%</label>
                                  <input type="range" min={20} max={100} value={layer.widthPct} onChange={(e) => updateLayer({ widthPct: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Прозрачность: {Math.round(layer.opacity * 100)}%</label>
                                  <input type="range" min={0.1} max={1} step={0.05} value={layer.opacity} onChange={(e) => updateLayer({ opacity: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Показ с (сек)</label>
                                  <input type="number" step={0.1} min={0} className="input" value={layer.startSec} onChange={(e) => updateLayer({ startSec: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>До (сек, 0=весь)</label>
                                  <input type="number" step={0.1} min={0} className="input" value={layer.endSec} onChange={(e) => updateLayer({ endSec: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Скорость: {layer.speed ?? 1}x</label>
                                  <input type="range" min={0.5} max={2.5} step={0.1} value={layer.speed ?? 1} onChange={(e) => updateLayer({ speed: Number(e.target.value) })} />
                                </div>
                                <div className="field" style={{ justifyContent: 'flex-end' }}>
                                  <button type="button" className="btn btn-sm" onClick={() => updateLayer({ xPct: 50, yPct: 50 })}>
                                    В центр (50/50)
                                  </button>
                                </div>
                              </div>
                              <label className="check-row" style={{ fontSize: '0.8rem' }}>
                                <input
                                  type="checkbox"
                                  checked={Boolean(layer.midrollFreeze)}
                                  onChange={(e) => {
                                    const enabled = e.target.checked;
                                    const patch: Partial<BannerLayer> = {
                                      midrollFreeze: enabled,
                                      useBannerAudio: enabled,
                                    };
                                    if (enabled && (!layer.startSec || layer.startSec <= 0)) {
                                      const clipDur = Math.max(1, activeClip.endSec - activeClip.startSec);
                                      const spd = Math.max(0.25, Number(layer.speed || 1));
                                      const effDur = Number(((asset?.duration || 3) / spd).toFixed(2));
                                      const autoStart =
                                        clipDur < 20
                                          ? Math.max(1, Number(((clipDur - 3 - effDur) / 2).toFixed(1)))
                                          : Math.min(12, Math.max(10, Number((clipDur - 3).toFixed(1))));
                                      patch.startSec = autoStart;
                                      patch.endSec = Number((autoStart + effDur).toFixed(2));
                                      patch.loop = false;
                                    }
                                    updateLayer(patch);
                                  }}
                                />
                                <span>Останавливать видео при баннере (стоп-кадр)</span>
                              </label>
                              {layer.midrollFreeze && (
                                <label className="check-row" style={{ fontSize: '0.78rem', paddingLeft: '1.25rem' }}>
                                  <input
                                    type="checkbox"
                                    checked={layer.useBannerAudio !== false}
                                    onChange={(e) => updateLayer({ useBannerAudio: e.target.checked })}
                                  />
                                  <span>Звук баннера вместо звука видео на паузе</span>
                                </label>
                              )}
                              <label className="check-row" style={{ fontSize: '0.8rem' }}>
                                <input
                                  type="checkbox"
                                  checked={Boolean(layer.chromaKey?.enabled)}
                                  onChange={(e) =>
                                    updateLayer({
                                      chromaKey: {
                                        enabled: e.target.checked,
                                        color: layer.chromaKey?.color || '#00ff00',
                                        similarity: layer.chromaKey?.similarity ?? 0.28,
                                        blend: layer.chromaKey?.blend ?? 0.1,
                                        despill: layer.chromaKey?.despill,
                                      },
                                    })
                                  }
                                />
                                <span>Удалить хромакей</span>
                              </label>
                              {layer.chromaKey?.enabled && (
                                <div className="field-grid">
                                  <div className="field">
                                    <label>Цвет фона</label>
                                    <input
                                      type="color"
                                      className="input"
                                      style={{ height: 32, padding: 2 }}
                                      value={layer.chromaKey.color}
                                      onChange={(e) => updateLayer({ chromaKey: { ...layer.chromaKey!, color: e.target.value } })}
                                    />
                                  </div>
                                  <div className="field">
                                    <label>Допуск: {layer.chromaKey.similarity}</label>
                                    <input
                                      type="range"
                                      min={0.05}
                                      max={0.6}
                                      step={0.02}
                                      value={layer.chromaKey.similarity}
                                      onChange={(e) => updateLayer({ chromaKey: { ...layer.chromaKey!, similarity: Number(e.target.value) } })}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="card">
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={Boolean(activeClip.ctaBadge?.enabled)}
                            onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, enabled: e.target.checked } })}
                          />
                          <strong>Текстовая рекламная плашка (промокод / CTA)</strong>
                        </label>
                        {activeClip.ctaBadge?.enabled && (
                          <>
                            <div className="field">
                              <label>Текст плашки</label>
                              <input
                                className="input"
                                value={activeClip.ctaBadge.text}
                                onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, text: e.target.value } })}
                              />
                            </div>
                            <div className="field-grid">
                              <div className="field">
                                <label>Фон плашки</label>
                                <input type="color" className="input" style={{ height: 34, padding: 2 }} value={activeClip.ctaBadge.bgColor} onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, bgColor: e.target.value } })} />
                              </div>
                              <div className="field">
                                <label>Цвет текста</label>
                                <input type="color" className="input" style={{ height: 34, padding: 2 }} value={activeClip.ctaBadge.textColor} onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, textColor: e.target.value } })} />
                              </div>
                              <div className="field">
                                <label>Позиция</label>
                                <select
                                  className="input"
                                  value={activeClip.ctaBadge.position}
                                  onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, position: e.target.value as 'top' | 'center' | 'bottom' } })}
                                >
                                  <option value="top">Сверху</option>
                                  <option value="center">По центру</option>
                                  <option value="bottom">Снизу</option>
                                </select>
                              </div>
                              <div className="field">
                                <label>Шрифт: {activeClip.ctaBadge.fontSize}px</label>
                                <input type="range" min={22} max={56} value={activeClip.ctaBadge.fontSize} onChange={(e) => patchActiveClip({ ctaBadge: { ...activeClip.ctaBadge, fontSize: Number(e.target.value) } })} />
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}

                  {inspectorTab === 'subtitles' && (
                    <>
                      <div className="card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Type size={15} /> Плашки текста на экране ({(activeClip.textLayers || []).length})
                          </strong>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              const next: TextOverlayLayer = {
                                id: `txt-${Date.now().toString(36)}`,
                                text: 'Он сделал это!',
                                fontFamily: 'impact',
                                fontSize: 34,
                                fontWeight: 700,
                                borderW: 0,
                                color: '#ffffff',
                                bgEnabled: true,
                                bgColor: '#111827',
                                bgOpacity: 0.85,
                                bgPadding: 12,
                                xPct: 50,
                                yPct: 16,
                                startSec: 0,
                                endSec: 0,
                              };
                              patchActiveClip({ textLayers: [...(activeClip.textLayers || []), next] });
                            }}
                          >
                            <Plus size={13} /> Добавить плашку
                          </button>
                        </div>

                        {(activeClip.textLayers || []).length === 0 && (
                          <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--muted)' }}>
                            Нажмите «Добавить плашку», чтобы поставить небольшую текстовую плашку в любое место кадра и отрегулировать размер, шрифт, отступы и фон.
                          </p>
                        )}

                        {(activeClip.textLayers || []).map((tl, idx) => {
                          const updateTextLayer = (patch: Partial<TextOverlayLayer>) => {
                            const next = (activeClip.textLayers || []).map((item, i) => (i === idx ? { ...item, ...patch } : item));
                            patchActiveClip({ textLayers: next });
                          };
                          return (
                            <div key={tl.id} className="layer-item">
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>Плашка #{idx + 1}</span>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() =>
                                    patchActiveClip({
                                      textLayers: (activeClip.textLayers || []).filter((item) => item.id !== tl.id),
                                    })
                                  }
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                              <textarea
                                rows={2}
                                className="input"
                                value={tl.text}
                                onChange={(e) => updateTextLayer({ text: e.target.value })}
                              />
                              <div className="field-grid">
                                <div className="field">
                                  <label>Шрифт</label>
                                  <select
                                    className="input"
                                    value={tl.fontFamily}
                                    onChange={(e) => updateTextLayer({ fontFamily: e.target.value as OverlayFontId })}
                                  >
                                    <option value="impact">Impact (TikTok жирный)</option>
                                    <option value="arial">Arial / Black</option>
                                    <option value="bahnschrift">Bahnschrift (современный)</option>
                                    <option value="trebuchet">Trebuchet MS</option>
                                    <option value="georgia">Georgia (книжный)</option>
                                    <option value="comic">Comic Sans</option>
                                    <option value="consolas">Consolas (моно)</option>
                                  </select>
                                </div>
                                <div className="field">
                                  <label>Размер текста: {tl.fontSize}px</label>
                                  <input
                                    type="range"
                                    min={16}
                                    max={120}
                                    value={tl.fontSize}
                                    onChange={(e) => updateTextLayer({ fontSize: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="field">
                                  <label>Толщина шрифта: {tl.fontWeight}</label>
                                  <input
                                    type="range"
                                    min={400}
                                    max={900}
                                    step={100}
                                    value={tl.fontWeight}
                                    onChange={(e) => updateTextLayer({ fontWeight: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="field">
                                  <label>Толщина обводки: {tl.borderW}px</label>
                                  <input
                                    type="range"
                                    min={0}
                                    max={10}
                                    step={1}
                                    value={tl.borderW}
                                    onChange={(e) => updateTextLayer({ borderW: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="field">
                                  <label>Позиция X: {tl.xPct}%</label>
                                  <input type="range" min={3} max={97} value={tl.xPct} onChange={(e) => updateTextLayer({ xPct: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Позиция Y: {tl.yPct}%</label>
                                  <input type="range" min={3} max={97} value={tl.yPct} onChange={(e) => updateTextLayer({ yPct: Number(e.target.value) })} />
                                </div>
                                <div className="field">
                                  <label>Цвет текста</label>
                                  <input
                                    type="color"
                                    className="input"
                                    style={{ height: 34, padding: 2 }}
                                    value={tl.color}
                                    onChange={(e) => updateTextLayer({ color: e.target.value })}
                                  />
                                </div>
                                <div className="field">
                                  <label>Цвет плашки</label>
                                  <input
                                    type="color"
                                    className="input"
                                    style={{ height: 34, padding: 2 }}
                                    value={tl.bgColor || '#111827'}
                                    onChange={(e) => updateTextLayer({ bgColor: e.target.value })}
                                  />
                                </div>
                                {tl.bgEnabled && (
                                  <>
                                    <div className="field">
                                      <label>Отступ плашки: {tl.bgPadding ?? 12}px</label>
                                      <input
                                        type="range"
                                        min={4}
                                        max={36}
                                        step={1}
                                        value={tl.bgPadding ?? 12}
                                        onChange={(e) => updateTextLayer({ bgPadding: Number(e.target.value) })}
                                      />
                                    </div>
                                    <div className="field">
                                      <label>Прозрачность фона: {Math.round((tl.bgOpacity ?? 0.85) * 100)}%</label>
                                      <input
                                        type="range"
                                        min={0.1}
                                        max={1}
                                        step={0.05}
                                        value={tl.bgOpacity ?? 0.85}
                                        onChange={(e) => updateTextLayer({ bgOpacity: Number(e.target.value) })}
                                      />
                                    </div>
                                  </>
                                )}
                                <div className="field">
                                  <label>Показ с (сек)</label>
                                  <input
                                    type="number"
                                    step={0.5}
                                    min={0}
                                    className="input"
                                    value={tl.startSec}
                                    onChange={(e) => updateTextLayer({ startSec: Number(e.target.value) })}
                                  />
                                </div>
                                <div className="field">
                                  <label>До (сек, 0=весь)</label>
                                  <input
                                    type="number"
                                    step={0.5}
                                    min={0}
                                    className="input"
                                    value={tl.endSec || 0}
                                    onChange={(e) => updateTextLayer({ endSec: Number(e.target.value) })}
                                  />
                                </div>
                              </div>
                              <label className="check-row">
                                <input
                                  type="checkbox"
                                  checked={Boolean(tl.bgEnabled)}
                                  onChange={(e) => updateTextLayer({ bgEnabled: e.target.checked })}
                                />
                                <span>Показывать фон плашки</span>
                              </label>
                            </div>
                          );
                        })}
                      </div>

                      <div className="card">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <strong style={{ fontSize: '0.86rem' }}>Автосубтитры сразу на видео ({activeClip.subtitles.length})</strong>
                          {activeClip.subtitles.length > 0 && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                patchActiveClip({
                                  subtitles: [],
                                  subtitleStyle: { ...activeClip.subtitleStyle, enabled: false },
                                });
                                notify('Субтитры очищены');
                              }}
                            >
                              <Trash2 size={12} /> Очистить
                            </button>
                          )}
                        </div>
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={activeClip.subtitleStyle?.enabled !== false}
                            onChange={(e) => patchActiveClip({ subtitleStyle: { ...activeClip.subtitleStyle, enabled: e.target.checked } })}
                          />
                          <span>Показывать автосубтитры на видео</span>
                        </label>

                        <div className="field-grid">
                          <div className="field">
                            <label>Стиль автосубтитров</label>
                            <select
                              className="input"
                              value={activeClip.subtitleStyle?.preset || 'viral-yellow'}
                              onChange={(e) => patchActiveClip({ subtitleStyle: { ...activeClip.subtitleStyle, preset: e.target.value as SubtitlePreset } })}
                            >
                              <option value="viral-yellow">Viral Жёлтый (Shorts/TikTok)</option>
                              <option value="clean-white">Чистый Белый</option>
                              <option value="neon-cyan">Неон Голубой</option>
                              <option value="box-dark">Тёмная подложка</option>
                            </select>
                          </div>
                          <div className="field">
                            <label>Позиция</label>
                            <select
                              className="input"
                              value={activeClip.subtitleStyle?.position || 'bottom'}
                              onChange={(e) => patchActiveClip({ subtitleStyle: { ...activeClip.subtitleStyle, position: e.target.value as 'top' | 'center' | 'bottom' } })}
                            >
                              <option value="bottom">Снизу</option>
                              <option value="center">По центру</option>
                              <option value="top">Сверху</option>
                            </select>
                          </div>
                          <div className="field">
                            <label>Размер: {activeClip.subtitleStyle?.fontSize || 58}px</label>
                            <input
                              type="range"
                              min={36}
                              max={84}
                              value={activeClip.subtitleStyle?.fontSize || 58}
                              onChange={(e) => patchActiveClip({ subtitleStyle: { ...activeClip.subtitleStyle, fontSize: Number(e.target.value) } })}
                            />
                          </div>
                          <div className="field">
                            <label>Язык речи</label>
                            <select className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
                              <option value="ru">Русский (ru)</option>
                              <option value="en">English (en)</option>
                            </select>
                          </div>
                        </div>

                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={Boolean(activeClip.subtitleStyle?.uppercase)}
                            onChange={(e) => patchActiveClip({ subtitleStyle: { ...activeClip.subtitleStyle, uppercase: e.target.checked } })}
                          />
                          <span>ЗАГЛАВНЫЕ БУКВЫ</span>
                        </label>

                        <button type="button" className="btn btn-sm btn-primary" disabled={subbing} onClick={handleGenerateSubtitles}>
                          <Sparkles size={14} /> {subbing ? 'Распознаём речь...' : 'Перегенерировать автосубтитры по речи'}
                        </button>

                        <details>
                          <summary style={{ cursor: 'pointer', fontSize: '0.78rem', color: 'var(--muted)' }}>
                            Ручная правка текста / импорт SRT ({activeClip.subtitles.length})
                          </summary>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.55rem' }}>

                          {activeClip.subtitles.length > 0 && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                              {activeClip.subtitles.map((sub, idx) => (
                                <div key={idx} style={{ display: 'grid', gridTemplateColumns: '56px 56px 1fr auto', gap: '0.35rem', alignItems: 'center' }}>
                                  <input
                                    type="number"
                                    step={0.1}
                                    className="input"
                                    value={sub.start}
                                    onChange={(e) => {
                                      const next = activeClip.subtitles.map((s, i) => (i === idx ? { ...s, start: Number(e.target.value) } : s));
                                      patchActiveClip({ subtitles: next });
                                    }}
                                  />
                                  <input
                                    type="number"
                                    step={0.1}
                                    className="input"
                                    value={sub.end}
                                    onChange={(e) => {
                                      const next = activeClip.subtitles.map((s, i) => (i === idx ? { ...s, end: Number(e.target.value) } : s));
                                      patchActiveClip({ subtitles: next });
                                    }}
                                  />
                                  <input
                                    className="input"
                                    value={sub.text}
                                    onChange={(e) => {
                                      const next = activeClip.subtitles.map((s, i) => (i === idx ? { ...s, text: e.target.value } : s));
                                      patchActiveClip({ subtitles: next });
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => patchActiveClip({ subtitles: activeClip.subtitles.filter((_, i) => i !== idx) })}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}

                          <textarea
                            rows={2}
                            className="input"
                            placeholder="Текст речи или SRT (по желанию)..."
                            value={transcriptDraft || srtInput}
                            onChange={(e) => { setTranscriptDraft(e.target.value); setSrtInput(e.target.value); }}
                          />
                          </div>
                        </details>
                      </div>
                    </>
                  )}

                  {inspectorTab === 'publish' && (
                    <div className="card">
                      <strong style={{ fontSize: '0.88rem' }}>Подготовка к публикации</strong>
                      <div className="field">
                        <label>Заголовок ролика</label>
                        <input
                          className="input"
                          value={activeClip.metadata?.title || ''}
                          onChange={(e) => patchActiveClip({ metadata: { ...activeClip.metadata, title: e.target.value } })}
                        />
                      </div>
                      <div className="field">
                        <label>Описание</label>
                        <textarea
                          rows={3}
                          className="input"
                          value={activeClip.metadata?.description || ''}
                          onChange={(e) => patchActiveClip({ metadata: { ...activeClip.metadata, description: e.target.value } })}
                        />
                      </div>
                      <div className="field">
                        <label>Хэштеги (через пробел)</label>
                        <input
                          className="input"
                          value={(activeClip.metadata?.hashtags || []).join(' ')}
                          onChange={(e) =>
                            patchActiveClip({
                              metadata: {
                                ...activeClip.metadata,
                                hashtags: e.target.value.split(/\s+/).filter(Boolean),
                              },
                            })
                          }
                        />
                      </div>

                      <div className="field">
                        <label>Платформы</label>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                          <label className="check-row">
                            <input type="checkbox" checked={pubPlatforms.includes('youtube')} onChange={() => togglePlatform('youtube')} />
                            <span>YouTube Shorts {state.settings.youtube.connected ? '✓' : '(OAuth не подключён)'}</span>
                          </label>
                          <label className="check-row">
                            <input type="checkbox" checked={pubPlatforms.includes('instagram')} onChange={() => togglePlatform('instagram')} />
                            <span>Instagram Reels {state.settings.instagram.connected ? '✓' : '(API не подключён)'}</span>
                          </label>
                          <label className="check-row">
                            <input type="checkbox" checked={pubPlatforms.includes('tiktok')} onChange={() => togglePlatform('tiktok')} />
                            <span>TikTok {state.settings.tiktok.connected ? '✓' : '(OAuth не подключён)'}</span>
                          </label>
                        </div>
                      </div>

                      <div className="field-grid">
                        <div className="field">
                          <label>Доступ</label>
                          <select className="input" value={pubPrivacy} onChange={(e) => setPubPrivacy(e.target.value)}>
                            <option value="public">Публичный</option>
                            <option value="unlisted">По ссылке</option>
                            <option value="private">Приватный</option>
                          </select>
                        </div>
                        <div className="field">
                          <label>Отложенный постинг</label>
                          <input type="datetime-local" className="input" value={pubScheduleAt} onChange={(e) => setPubScheduleAt(e.target.value)} />
                        </div>
                      </div>

                      {activeClip.status !== 'ready' && (
                        <button type="button" className="btn btn-accent2" onClick={() => handleRenderClip(activeClip.id)}>
                          Сначала отрендерить клип
                        </button>
                      )}

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={publishingNow || activeClip.status !== 'ready'}
                          onClick={() => handlePublish('now')}
                        >
                          <Send size={14} /> Опубликовать через API сейчас
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={publishingNow || activeClip.status !== 'ready'}
                          onClick={() => handlePublish('schedule')}
                        >
                          <Clock size={14} /> Поставить в расписание
                        </button>
                        <button
                          type="button"
                          className="btn"
                          disabled={publishingNow || activeClip.status !== 'ready'}
                          onClick={() => handlePublish('export')}
                        >
                          <Download size={14} /> Сохранить готовый Экспорт-пак
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        </main>
      )}

      {/* PARTNER HUB, BANNERS & GAMEPLAY VIDEOS VIEW */}
      {view === 'banners' && (
        <PartnerHub
          state={state}
          onRefresh={refreshState}
          onNotify={notify}
          onUploadBanner={handleUploadBanner}
        />
      )}

      {/* PUBLISH QUEUE VIEW */}
      {view === 'queue' && (
        <main className="page-container">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h1 style={{ margin: 0, fontSize: '1.25rem' }}>Очередь публикаций и экспорт</h1>
            <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(true)}>
              <Settings size={14} /> Настроить OAuth-аккаунты
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            {state.publishQueue.map((job) => (
              <div key={job.id} className="card">
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <strong style={{ fontSize: '0.95rem' }}>{job.title}</strong>
                    <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                      Статус: <strong>{job.status}</strong>
                      {job.scheduledAt ? ` • По расписанию: ${new Date(job.scheduledAt).toLocaleString()}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    {job.exportUrl && (
                      <a className="btn btn-sm" href={job.exportUrl} download>
                        <Download size={13} /> Скачать MP4
                      </a>
                    )}
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => api.runPublishJob(job.id, false).then(refreshState)}>
                      <Send size={13} /> Отправить сейчас
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => api.deletePublishJob(job.id).then(refreshState)}>
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.6rem' }}>
                  {job.platforms.map((p) => {
                    const res = job.results?.[p];
                    return (
                      <div key={p} className="card" style={{ background: 'var(--surface)', padding: '0.6rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ textTransform: 'capitalize', fontSize: '0.84rem' }}>{p}</strong>
                          <span className={`status-tag ${res?.status === 'published' ? 'status-tag-ok' : res?.status === 'failed' ? 'status-tag-err' : ''}`}>
                            <span className={`status-dot ${res?.status === 'published' ? 'ok' : res?.status === 'failed' ? 'err' : ''}`} />
                            {res?.status || 'ожидание'}
                          </span>
                        </div>
                        {res?.error && <div style={{ fontSize: '0.74rem', color: '#f87171' }}>{res.error}</div>}
                        {res?.message && <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{res.message}</div>}
                        {res?.url && (
                          <a href={res.url} target="_blank" rel="noreferrer" style={{ fontSize: '0.76rem', color: 'var(--accent-2)' }}>
                            Открыть публикацию
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {state.publishQueue.length === 0 && (
              <p style={{ color: 'var(--muted)' }}>Очередь публикаций пуста. Откройте любой готовый клип в Студии на вкладке «Постинг».</p>
            )}
          </div>
        </main>
      )}

      <SettingsDialog
        open={settingsOpen}
        settings={state.settings}
        onClose={() => setSettingsOpen(false)}
        onUpdated={(next) => setState((prev) => ({ ...prev, settings: next }))}
        onNotify={notify}
      />

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
