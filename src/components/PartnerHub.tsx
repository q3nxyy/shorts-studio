import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Gamepad2,
  Link2,
  Plus,
  ShieldCheck,
  Smile,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import { BannerLayer, LayoutMode, PartnerCampaign, StudioState } from '../types';

interface Props {
  state: StudioState;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onUploadBanner: (file: File | undefined) => Promise<void>;
}

const SAFE_ZONES: Record<string, { label: string; xPct: number; yPct: number; widthPct: number }> = {
  center: { label: 'Центр экрана (50%, 50%)', xPct: 50, yPct: 50, widthPct: 70 },
  'split-seam': { label: 'Стык сплит-скрина (Y=58%)', xPct: 50, yPct: 58, widthPct: 82 },
  'bottom-safe': { label: 'Низ над кнопками (Y=78%)', xPct: 50, yPct: 78, widthPct: 78 },
  'top-safe': { label: 'Верх безопасный (Y=14%)', xPct: 50, yPct: 14, widthPct: 78 },
};

export function PartnerHub({ state, onRefresh, onNotify, onUploadBanner }: Props) {
  const campaigns = state.partnerCampaigns || [];
  const [selectedId, setSelectedId] = useState<string>(campaigns.find((c) => c.active)?.id || campaigns[0]?.id || '');
  const current = campaigns.find((c) => c.id === selectedId) || campaigns[0] || null;

  const [draft, setDraft] = useState<PartnerCampaign | null>(current);
  const [saving, setSaving] = useState(false);

  // Gameplay URL downloader
  const [bgUrl, setBgUrl] = useState('');
  const [bgStart, setBgStart] = useState('');
  const [bgEnd, setBgEnd] = useState('');
  const [uploadingBg, setUploadingBg] = useState(false);

  // Physics generator
  const [genStyle, setGenStyle] = useState<
    | 'spiral-rings'
    | 'multiply-rings'
    | 'web-weaver'
    | 'circle-layers'
    | 'ball-crusher'
    | 'wall-breaker'
    | 'pendulum-wave'
    | 'growing-ball'
    | 'polygon-escape'
    | 'laser-sweep'
  >('spiral-rings');
  const [genDuration, setGenDuration] = useState(30);
  const [genSpeed, setGenSpeed] = useState<'chill' | 'medium' | 'fast'>('medium');
  const [genPalette, setGenPalette] = useState<'neon' | 'fire' | 'emerald' | 'rainbow'>('neon');
  const [genSound, setGenSound] = useState(false);
  const [generatingBg, setGeneratingBg] = useState(false);

  // Reaction videos uploader/downloader
  const [reactionUrl, setReactionUrl] = useState('');
  const [reactionStart, setReactionStart] = useState('');
  const [reactionEnd, setReactionEnd] = useState('');
  const [uploadingReaction, setUploadingReaction] = useState(false);

  useEffect(() => {
    setDraft(current ? structuredClone(current) : null);
  }, [current?.id, state.partnerCampaigns]);

  const handleCreateCampaign = async () => {
    const res = await api.createCampaign({
      name: `Партнёрка #${campaigns.length + 1}`,
      active: campaigns.length === 0,
      layoutMode: 'split-screen',
      bgVideoId: 'random',
    });
    await onRefresh();
    setSelectedId(res.campaign.id);
    onNotify('Создана новая партнёрская кампания');
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await api.updateCampaign(draft.id, draft);
      await onRefresh();
      onNotify(`Правила «${draft.name}» сохранены`);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (id: string) => {
    await api.activateCampaign(id);
    await onRefresh();
    onNotify('Активная партнёрка обновлена — теперь она применяется ко всем новым нарезкам');
  };

  const handleApplyAll = async () => {
    if (!draft) return;
    await api.updateCampaign(draft.id, draft);
    const res = await api.applyCampaignAll(draft.id);
    await onRefresh();
    onNotify(`Правила и баннеры применены ко всем клипам (${res.updatedCount})`);
  };

  const addBannerToCampaign = (bannerId: string) => {
    if (!draft || !bannerId) return;
    const asset = state.banners.find((b) => b.id === bannerId);
    const zone = SAFE_ZONES[draft.rules.safeZone] || SAFE_ZONES.center;
    const def = asset?.defaultLayer || {};
    const layer: BannerLayer = {
      id: `cl-${Date.now().toString(36)}`,
      bannerId,
      xPct: def.xPct ?? zone.xPct,
      yPct: def.yPct ?? zone.yPct,
      widthPct: def.widthPct ?? zone.widthPct,
      opacity: def.opacity ?? 1,
      speed: def.speed ?? 1,
      loop: def.loop ?? false,
      chromaKey: def.chromaKey ?? { enabled: false, color: '#00ff00', similarity: 0.28, blend: 0.1 },
      startSec: 0,
      endSec: 0,
    };
    setDraft({ ...draft, bannerLayers: [...draft.bannerLayers, layer] });
  };

  const applySafeZone = (zoneKey: 'center' | 'split-seam' | 'bottom-safe' | 'top-safe') => {
    if (!draft) return;
    const z = SAFE_ZONES[zoneKey];
    setDraft({
      ...draft,
      rules: { ...draft.rules, safeZone: zoneKey },
      bannerLayers: draft.bannerLayers.map((l) => ({
        ...l,
        xPct: z.xPct,
        yPct: z.yPct,
        widthPct: Math.max(l.widthPct || 0, z.widthPct),
      })),
    });
  };

  const handleUploadBgVideo = async (file: File | undefined) => {
    if (!file) return;
    setUploadingBg(true);
    try {
      const res = await api.uploadBgVideo(file);
      await onRefresh();
      onNotify(`Залипалка «${res.bgVideo.name}» добавлена`);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setUploadingBg(false);
    }
  };

  const handleDownloadBgUrl = async () => {
    if (!bgUrl.trim()) return;
    try {
      await api.importFromUrl({
        url: bgUrl.trim(),
        quality: '720',
        startTime: bgStart.trim(),
        endTime: bgEnd.trim(),
        target: 'bg-video',
      });
      setBgUrl('');
      setBgStart('');
      setBgEnd('');
      await onRefresh();
      onNotify('Скачивание видео-залипалки запущено...');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const handleGenerateBg = async () => {
    setGeneratingBg(true);
    try {
      await api.generateBgVideo({
        style: genStyle,
        durationSec: genDuration,
        speed: genSpeed,
        paletteKey: genPalette,
        withSound: genSound,
      });
      await onRefresh();
      onNotify('Автогенерация залипалки запущена! Прогресс виден ниже.');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setGeneratingBg(false);
    }
  };

  const handleUploadReactionVideo = async (file: File | undefined) => {
    if (!file) return;
    setUploadingReaction(true);
    try {
      const res = await api.uploadReactionVideo(file);
      await onRefresh();
      onNotify(`Реакция «${res.reactionVideo.name}» добавлена`);
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setUploadingReaction(false);
    }
  };

  const handleDownloadReactionUrl = async () => {
    if (!reactionUrl.trim()) return;
    try {
      await api.importFromUrl({
        url: reactionUrl.trim(),
        quality: '720',
        startTime: reactionStart.trim(),
        endTime: reactionEnd.trim(),
        target: 'reaction-video',
      });
      setReactionUrl('');
      setReactionStart('');
      setReactionEnd('');
      await onRefresh();
      onNotify('Скачивание видео-реакции запущено...');
    } catch (err) {
      onNotify((err as Error).message);
    }
  };

  const bgDownloadJobs = (state.downloadJobs || []).filter((j) => j.target === 'bg-video');
  const reactionDownloadJobs = (state.downloadJobs || []).filter((j) => j.target === 'reaction-video');

  return (
    <main className="page-container" style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {/* SECTION 1: Partner Campaigns & Auto-Rules */}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <ShieldCheck size={20} /> Партнёрки и авто-вставка по правилам
            </h1>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.84rem', color: 'var(--muted)' }}>
              Настройте кампанию один раз — студия сама вставит баннер, залипалку снизу, промокод, ERID и хэштеги в каждый нарезанный шортс.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={handleCreateCampaign}>
            <Plus size={15} /> Новая партнёрка
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '1rem' }}>
          {campaigns.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-sm ${draft?.id === c.id ? 'btn-primary' : ''}`}
              onClick={() => setSelectedId(c.id)}
            >
              {c.active && <CheckCircle2 size={13} />} {c.name}
            </button>
          ))}
        </div>

        {draft && (
          <div className="card" style={{ gap: '1rem' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <input
                  className="input"
                  style={{ minWidth: 260, fontWeight: 600 }}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
                {draft.active ? (
                  <span className="pill pill-ready"><CheckCircle2 size={12} /> Активная по умолчанию</span>
                ) : (
                  <button type="button" className="btn btn-sm" onClick={() => handleActivate(draft.id)}>
                    Сделать активной
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm btn-accent2" onClick={handleApplyAll}>
                  <Sparkles size={14} /> Применить ко всем клипам
                </button>
                <button type="button" className="btn btn-sm btn-primary" disabled={saving} onClick={handleSave}>
                  {saving ? 'Сохранение...' : 'Сохранить правила'}
                </button>
                {campaigns.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => api.deleteCampaign(draft.id).then(onRefresh)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="cards-grid">
              {/* Layout & Bottom Gameplay */}
              <div className="card" style={{ background: 'var(--surface)' }}>
                <strong style={{ fontSize: '0.88rem' }}>1. Формат и нижнее видео</strong>
                <div className="field">
                  <label>Режим компоновки 9:16</label>
                  <select
                    className="input"
                    value={draft.layoutMode}
                    onChange={(e) => setDraft({ ...draft, layoutMode: e.target.value as LayoutMode })}
                  >
                    <option value="split-screen">Сплит-скрин 60/40 (сверху ролик, снизу залипалка)</option>
                    <option value="reaction-split">Реакция сверху 40% + видео снизу 60%</option>
                    <option value="blur-fill">Размытый фон + кадр по центру</option>
                    <option value="center-crop">Полный экран 9:16 (центр-кроп)</option>
                  </select>
                </div>
                {draft.layoutMode === 'split-screen' && (
                  <div className="field">
                    <label>Геймплей / залипалка снизу</label>
                    <select
                      className="input"
                      value={draft.bgVideoId || 'random'}
                      onChange={(e) => setDraft({ ...draft, bgVideoId: e.target.value })}
                    >
                      <option value="random">Случайная из библиотеки ({state.bgVideos.length} шт.)</option>
                      {state.bgVideos.map((v) => (
                        <option key={v.id} value={v.id}>{v.name} ({v.duration}с)</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="field-grid">
                  <div className="field">
                    <label>Мин. длина клипа (сек)</label>
                    <input
                      type="number"
                      min={3}
                      className="input"
                      value={draft.rules.minClipDurationSec}
                      onChange={(e) => setDraft({ ...draft, rules: { ...draft.rules, minClipDurationSec: Number(e.target.value) } })}
                    />
                  </div>
                  <div className="field">
                    <label>Мин. показ баннера (сек)</label>
                    <input
                      type="number"
                      min={0}
                      className="input"
                      value={draft.rules.minBannerVisibleSec}
                      onChange={(e) => setDraft({ ...draft, rules: { ...draft.rules, minBannerVisibleSec: Number(e.target.value) } })}
                    />
                  </div>
                </div>
              </div>

              {/* Banner placement & Safe Zones */}
              <div className="card" style={{ background: 'var(--surface)' }}>
                <strong style={{ fontSize: '0.88rem' }}>2. Баннеры, скорость и хромакей</strong>
                <div className="field">
                  <label>Расписание вставки баннера</label>
                  <select
                    className="input"
                    value={draft.rules.bannerScheduleMode || 'fixed'}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: {
                          ...draft.rules,
                          bannerScheduleMode: e.target.value as 'fixed' | 'by-duration' | 'full-loop' | 'playerok-midroll',
                        },
                      })
                    }
                  >
                    <option value="full-loop">На весь ролик (зациклить — стандартный Playerok)</option>
                    <option value="playerok-midroll">Мидролл Playerok (10–20с / не посл. 3с + заморозка)</option>
                    <option value="by-duration">По длительности (NatriaVPN): до 2 мин — середина; от 2 мин — 0:30 и 1:30</option>
                    <option value="fixed">Фиксированный интервал (как задано в слое)</option>
                  </select>
                </div>
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  {(Object.keys(SAFE_ZONES) as Array<'center' | 'split-seam' | 'bottom-safe' | 'top-safe'>).map((zk) => (
                    <button
                      key={zk}
                      type="button"
                      className={`btn btn-sm ${draft.rules.safeZone === zk ? 'btn-primary' : ''}`}
                      onClick={() => applySafeZone(zk)}
                    >
                      {SAFE_ZONES[zk].label}
                    </button>
                  ))}
                </div>
                <div className="field">
                  <label>Добавить баннер в правила партнёрки</label>
                  <select className="input" value="" onChange={(e) => addBannerToCampaign(e.target.value)}>
                    <option value="">+ Выбрать загруженный баннер...</option>
                    {state.banners.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                {draft.bannerLayers.map((l, idx) => {
                  const asset = state.banners.find((b) => b.id === l.bannerId);
                  const updateCampaignLayer = (patch: Partial<BannerLayer>) =>
                    setDraft({
                      ...draft,
                      bannerLayers: draft.bannerLayers.map((x) => (x.id === l.id ? { ...x, ...patch } : x)),
                    });
                  return (
                    <div key={l.id} className="card" style={{ padding: '0.6rem', gap: '0.45rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
                        <strong>#{idx + 1} {asset?.name || 'Баннер'}</strong>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setDraft({ ...draft, bannerLayers: draft.bannerLayers.filter((x) => x.id !== l.id) })}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, fontSize: '0.75rem' }}>
                        <div className="field">
                          <label>Y %</label>
                          <input type="number" className="input" value={l.yPct} onChange={(e) => updateCampaignLayer({ yPct: Number(e.target.value) })} />
                        </div>
                        <div className="field">
                          <label>Масштаб %</label>
                          <input type="number" min={10} max={100} className="input" value={l.widthPct} onChange={(e) => updateCampaignLayer({ widthPct: Number(e.target.value) })} />
                        </div>
                        <div className="field">
                          <label>Скорость (x)</label>
                          <input type="number" step={0.1} min={0.5} max={3} className="input" value={l.speed ?? 1} onChange={(e) => updateCampaignLayer({ speed: Number(e.target.value) })} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.78rem' }}>
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={Boolean(l.chromaKey?.enabled)}
                            onChange={(e) =>
                              updateCampaignLayer({
                                chromaKey: {
                                  enabled: e.target.checked,
                                  color: l.chromaKey?.color || '#00ff00',
                                  similarity: l.chromaKey?.similarity ?? 0.28,
                                  blend: l.chromaKey?.blend ?? 0.1,
                                  despill: l.chromaKey?.despill,
                                },
                              })
                            }
                          />
                          <span>Хромакей ({l.chromaKey?.color || '#00ff00'})</span>
                        </label>
                        <label className="check-row">
                          <input
                            type="checkbox"
                            checked={Boolean(l.midrollFreeze)}
                            onChange={(e) =>
                              updateCampaignLayer({
                                midrollFreeze: e.target.checked,
                                useBannerAudio: e.target.checked,
                              })
                            }
                          />
                          <span>Останавливать видео при баннере (стоп-кадр)</span>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Mandatory CTA, Description, ERID & Hashtags */}
              <div className="card" style={{ background: 'var(--surface)' }}>
                <strong style={{ fontSize: '0.88rem' }}>3. Обязательные текст, промокод и хэштеги</strong>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.ctaBadge?.enabled)}
                    onChange={(e) => setDraft({ ...draft, ctaBadge: { ...draft.ctaBadge, enabled: e.target.checked } })}
                  />
                  <span>Вставлять промо-плашку поверх видео</span>
                </label>
                {draft.ctaBadge?.enabled && (
                  <input
                    className="input"
                    placeholder="ПРОМОКОД: ..."
                    value={draft.ctaBadge.text}
                    onChange={(e) => setDraft({ ...draft, ctaBadge: { ...draft.ctaBadge, text: e.target.value } })}
                  />
                )}
                <div className="field">
                  <label>Обязательный текст в описании (ссылка / призыв)</label>
                  <textarea
                    rows={2}
                    className="input"
                    value={draft.rules.requiredDescriptionAppend}
                    onChange={(e) =>
                      setDraft({ ...draft, rules: { ...draft.rules, requiredDescriptionAppend: e.target.value } })
                    }
                  />
                </div>
                <div className="field-grid">
                  <div className="field">
                    <label>Маркировка / ERID (если нужна)</label>
                    <input
                      className="input"
                      placeholder="Реклама. Erid: ..."
                      value={draft.rules.eridOrMarker}
                      onChange={(e) => setDraft({ ...draft, rules: { ...draft.rules, eridOrMarker: e.target.value } })}
                    />
                  </div>
                  <div className="field">
                    <label>Обязательные хэштеги</label>
                    <input
                      className="input"
                      value={draft.rules.requiredHashtags.join(' ')}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          rules: { ...draft.rules, requiredHashtags: e.target.value.split(/\s+/).filter(Boolean) },
                        })
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 2: Bottom Gameplay / Satisfying Retention Videos */}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Gamepad2 size={19} /> Библиотека геймплея и видео-залипалок (нижние 40%)
            </h2>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: 'var(--muted)' }}>
              Minecraft паркур, GTA гонки, ASMR, нарезка мыла/слайма — загрузите с диска или скачайте по ссылке YouTube. Звук автоматически заглушается при рендере.
            </p>
          </div>
          <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> {uploadingBg ? 'Загрузка...' : 'Загрузить залипалку (MP4/MOV)'}
            <input type="file" accept="video/*" hidden onChange={(e) => handleUploadBgVideo(e.target.files?.[0])} />
          </label>
        </div>

        <div className="card" style={{ marginBottom: '1rem' }}>
          <strong style={{ fontSize: '0.88rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Sparkles size={16} /> Автогенератор видео-залипалок (физика шарика + уровни)
          </strong>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.6rem', alignItems: 'end' }}>
            <div className="field">
              <label>Сюжет залипалки (TikTok)</label>
              <select className="input" value={genStyle} onChange={(e) => setGenStyle(e.target.value as typeof genStyle)}>
                <option value="spiral-rings">14 неоновых колец + взрыв искр (как ChaosLab)</option>
                <option value="multiply-rings">Вылетел 1 шар → появились 2 + счётчик (как Zenon)</option>
                <option value="web-weaver">Паутина неоновых струн в круге (как Lolux)</option>
                <option value="circle-layers">Разрушение цветных слоёв круга</option>
                <option value="ball-crusher">Шестерёнки + 160 цветных шаров (как NexusBoxLab)</option>
                <option value="wall-breaker">Шарик пробивает стенки → уровни</option>
                <option value="pendulum-wave">Волна маятников + перезвон (ASMR)</option>
                <option value="growing-ball">Шар растёт от каждого удара (TikTok)</option>
                <option value="polygon-escape">Побег из вращающихся гексагонов</option>
                <option value="laser-sweep">Неоновые лазеры + цепные взрывы</option>
              </select>
            </div>
            <div className="field">
              <label>Длительность (сек)</label>
              <input type="number" min={8} max={90} className="input" value={genDuration} onChange={(e) => setGenDuration(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Скорость</label>
              <select className="input" value={genSpeed} onChange={(e) => setGenSpeed(e.target.value as typeof genSpeed)}>
                <option value="chill">Спокойная</option>
                <option value="medium">Средняя (оптимально)</option>
                <option value="fast">Безумная (TikTok)</option>
              </select>
            </div>
            <div className="field">
              <label>Палитра</label>
              <select className="input" value={genPalette} onChange={(e) => setGenPalette(e.target.value as typeof genPalette)}>
                <option value="neon">Киберпанк Неон</option>
                <option value="fire">Огонь и Лава</option>
                <option value="emerald">Изумруд / Мята</option>
                <option value="rainbow">Радужный градиент</option>
              </select>
            </div>
            <label className="check-row" style={{ paddingBottom: 8 }}>
              <input type="checkbox" checked={genSound} onChange={(e) => setGenSound(e.target.checked)} />
              <span>ASMR-клики (WAV)</span>
            </label>
            <button type="button" className="btn btn-primary" disabled={generatingBg} onClick={handleGenerateBg}>
              <Sparkles size={14} /> {generatingBg ? 'Запуск...' : 'Сгенерировать 1080×768'}
            </button>
          </div>
        </div>

        <div className="card" style={{ marginBottom: '1rem' }}>
          <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Link2 size={15} /> Скачать геймплей / залипалку по ссылке (yt-dlp)
          </strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <input
              type="url"
              className="input"
              style={{ flex: '2 1 260px' }}
              placeholder="Ссылка на YouTube (например, паркур без АП)..."
              value={bgUrl}
              onChange={(e) => setBgUrl(e.target.value)}
            />
            <input className="input" style={{ width: 110 }} placeholder="С (00:00)" value={bgStart} onChange={(e) => setBgStart(e.target.value)} />
            <input className="input" style={{ width: 110 }} placeholder="До (02:00)" value={bgEnd} onChange={(e) => setBgEnd(e.target.value)} />
            <button type="button" className="btn btn-accent2" disabled={!bgUrl.trim()} onClick={handleDownloadBgUrl}>
              <Download size={14} /> Скачать в залипалки
            </button>
          </div>
          {bgDownloadJobs.slice(0, 2).map((dj) => (
            <div key={dj.id} style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{dj.title}</span>
                <span className={`pill ${dj.status === 'ready' ? 'pill-ready' : dj.status === 'error' ? 'pill-error' : 'pill-rendering'}`}>
                  {dj.status === 'downloading' ? `${dj.progress}%` : dj.status === 'ready' ? 'Готово' : 'Ошибка'}
                </span>
              </div>
              {dj.status === 'downloading' && <progress max={100} value={dj.progress || 5} />}
              {dj.error && <span style={{ color: '#f87171' }}>{dj.error}</span>}
            </div>
          ))}
        </div>

        <div className="cards-grid">
          {state.bgVideos.map((v) => (
            <div key={v.id} className="card">
              <div style={{ height: 130, borderRadius: 8, overflow: 'clip', background: '#05070b' }}>
                <video src={v.url} muted loop controls style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ minInlineSize: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem', whiteSpace: 'nowrap', overflow: 'clip', textOverflow: 'ellipsis' }}>
                    {v.name}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                    {v.duration}с • {v.width}×{v.height}
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => api.deleteBgVideo(v.id).then(onRefresh)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
          {state.bgVideos.length === 0 && (
            <p style={{ color: 'var(--muted)' }}>Пока нет залипалок. Загрузите MP4 или скачайте по ссылке выше.</p>
          )}
        </div>
      </section>

      {/* SECTION 2.5: Top 40% Reaction Facecam Videos */}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Smile size={19} /> Библиотека реакционеров (верхние 40% — анти-бан TikTok)
            </h2>
            <p style={{ margin: '0.2rem 0 0', fontSize: '0.82rem', color: 'var(--muted)' }}>
              Зацикленные видео с лицом/реакциями (сверху без звука, основное видео снизу 60%) сильно повышают уникальность для алгоритмов TikTok/Shorts.
            </p>
          </div>
          <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> {uploadingReaction ? 'Загрузка...' : 'Загрузить реакцию (MP4/MOV)'}
            <input type="file" accept="video/*" hidden onChange={(e) => handleUploadReactionVideo(e.target.files?.[0])} />
          </label>
        </div>

        <div className="card" style={{ marginBottom: '1rem' }}>
          <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <Link2 size={15} /> Скачать реакцию по ссылке (YouTube / Shorts / TikTok)
          </strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            <input
              type="url"
              className="input"
              style={{ flex: '2 1 260px' }}
              placeholder="Ссылка на YouTube green-screen/facecam реакцию..."
              value={reactionUrl}
              onChange={(e) => setReactionUrl(e.target.value)}
            />
            <input className="input" style={{ width: 110 }} placeholder="С (00:05)" value={reactionStart} onChange={(e) => setReactionStart(e.target.value)} />
            <input className="input" style={{ width: 110 }} placeholder="До (00:25)" value={reactionEnd} onChange={(e) => setReactionEnd(e.target.value)} />
            <button type="button" className="btn btn-accent2" disabled={!reactionUrl.trim()} onClick={handleDownloadReactionUrl}>
              <Download size={14} /> Скачать в реакции
            </button>
          </div>
          {reactionDownloadJobs.slice(0, 2).map((dj) => (
            <div key={dj.id} style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{dj.title}</span>
                <span className={`pill ${dj.status === 'ready' ? 'pill-ready' : dj.status === 'error' ? 'pill-error' : 'pill-rendering'}`}>
                  {dj.status === 'downloading' ? `${dj.progress}%` : dj.status === 'ready' ? 'Готово' : 'Ошибка'}
                </span>
              </div>
              {dj.status === 'downloading' && <progress max={100} value={dj.progress || 5} />}
              {dj.error && <span style={{ color: '#f87171' }}>{dj.error}</span>}
            </div>
          ))}
        </div>

        <div className="cards-grid">
          {(state.reactionVideos || []).map((rv) => (
            <div key={rv.id} className="card">
              <div style={{ height: 130, borderRadius: 8, overflow: 'clip', background: '#05070b' }}>
                <video src={rv.url} muted loop controls style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ minInlineSize: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem', whiteSpace: 'nowrap', overflow: 'clip', textOverflow: 'ellipsis' }}>
                    {rv.name}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>
                    {rv.durationSec}с • {rv.width}×{rv.height}
                  </div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => api.deleteReactionVideo(rv.id).then(onRefresh)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
          {(state.reactionVideos || []).length === 0 && (
            <p style={{ color: 'var(--muted)' }}>Пока нет реакций. Загрузите MP4 со стримером/блогером или скачайте отрезок с YouTube по ссылке выше.</p>
          )}
        </div>
      </section>

      {/* SECTION 3: Graphic Banners */}
      <section>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ margin: 0, fontSize: '1.15rem' }}>Графические баннеры партнёров (PNG / GIF / MP4)</h2>
          <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> Загрузить баннер
            <input type="file" accept="image/*,video/*,.gif" hidden onChange={(e) => onUploadBanner(e.target.files?.[0])} />
          </label>
        </div>

        <div className="cards-grid">
          {state.banners.map((b) => (
            <div key={b.id} className="card">
              <div style={{ height: 120, display: 'grid', placeItems: 'center', background: '#05070b', borderRadius: 8, overflow: 'clip' }}>
                {b.mediaType === 'video' && !b.url.toLowerCase().endsWith('.gif') ? (
                  <video src={b.url} controls style={{ maxHeight: '100%', maxWidth: '100%' }} />
                ) : (
                  <img src={b.url} alt={b.name} style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem' }}>{b.name}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>{b.width}×{b.height} • {b.mediaType}</div>
                </div>
                <button type="button" className="btn btn-sm" onClick={() => api.deleteBanner(b.id).then(onRefresh)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
