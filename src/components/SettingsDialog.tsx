import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, X } from 'lucide-react';
import { StudioSettings } from '../types';
import { api } from '../api';

interface Props {
  open: boolean;
  settings: StudioSettings;
  onClose: () => void;
  onUpdated: (next: StudioSettings) => void;
  onNotify: (msg: string) => void;
}

export function SettingsDialog({ open, settings, onClose, onUpdated, onNotify }: Props) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [geminiKey, setGeminiKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [publicBaseUrl, setPublicBaseUrl] = useState(settings.publicBaseUrl);

  const [ytClientId, setYtClientId] = useState(settings.youtube.clientId);
  const [ytClientSecret, setYtClientSecret] = useState('');

  const [igAppId, setIgAppId] = useState(settings.instagram.appId);
  const [igAppSecret, setIgAppSecret] = useState('');
  const [igUserId, setIgUserId] = useState(settings.instagram.igUserId);
  const [igAccessToken, setIgAccessToken] = useState('');

  const [ttClientKey, setTtClientKey] = useState(settings.tiktok.clientKey);
  const [ttClientSecret, setTtClientSecret] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setPublicBaseUrl(settings.publicBaseUrl);
    setYtClientId(settings.youtube.clientId);
    setIgAppId(settings.instagram.appId);
    setIgUserId(settings.instagram.igUserId);
    setTtClientKey(settings.tiktok.clientKey);
  }, [settings]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light dismiss if browser lacks closedby="any"
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onDown = (e: PointerEvent) => { pressedOutside = outside(e); };
      const onUp = (e: PointerEvent) => { if (pressedOutside && outside(e)) dialog.close(); };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.updateSettings({
        geminiApiKey: geminiKey,
        openaiApiKey: openaiKey,
        publicBaseUrl,
        youtube: { clientId: ytClientId, clientSecret: ytClientSecret },
        instagram: { appId: igAppId, appSecret: igAppSecret, igUserId, accessToken: igAccessToken },
        tiktok: { clientKey: ttClientKey, clientSecret: ttClientSecret },
      });
      onUpdated(res.settings);
      setGeminiKey('');
      setOpenaiKey('');
      setYtClientSecret('');
      setIgAppSecret('');
      setIgAccessToken('');
      setTtClientSecret('');
      onNotify('Настройки сохранены');
    } catch (err) {
      onNotify((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openOAuth = async (platform: 'youtube' | 'instagram' | 'tiktok') => {
    await handleSave();
    window.open(`/api/oauth/${platform}/start`, `oauth_${platform}`, 'width=560,height=700');
  };

  const disconnect = async (platform: 'youtube' | 'instagram' | 'tiktok') => {
    const res = await api.updateSettings({ [platform]: { disconnect: true } });
    onUpdated(res.settings);
    onNotify(`Аккаунт ${platform} отключён`);
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-dialog-title"
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="dialog-head">
        <h1 id="settings-dialog-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <KeyRound size={18} /> API ключи и аккаунты для автопостинга
        </h1>
        <button type="button" className="btn btn-sm" onClick={() => dialogRef.current?.close()} aria-label="Закрыть">
          <X size={16} />
        </button>
      </div>

      <div className="dialog-body">
        <div className="card">
          <strong style={{ fontSize: '0.9rem' }}>Нейросети (опционально — для AI-нарезки и точных субтитров)</strong>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="gemini-key">
                Gemini API Key {settings.hasGeminiKey ? '✓ установлен' : ''}
              </label>
              <input
                id="gemini-key"
                type="password"
                className="input"
                placeholder={settings.hasGeminiKey ? '•••••••• (уже сохранён)' : 'AIza...'}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                autoFocus
              />
            </div>
            <div className="field">
              <label htmlFor="openai-key">
                OpenAI API Key (Whisper) {settings.hasOpenaiKey ? '✓ установлен' : ''}
              </label>
              <input
                id="openai-key"
                type="password"
                className="input"
                placeholder={settings.hasOpenaiKey ? '•••••••• (уже сохранён)' : 'sk-...'}
                value={openaiKey}
                onChange={(e) => setOpenaiKey(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="public-base-url">Публичный HTTPS URL сервера (нужен для Instagram Reels и OAuth redirect)</label>
            <input
              id="public-base-url"
              type="url"
              className="input"
              value={publicBaseUrl}
              onChange={(e) => setPublicBaseUrl(e.target.value)}
              placeholder="http://localhost:3001 или https://your-tunnel.trycloudflare.com"
            />
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: '0.9rem' }}>YouTube Shorts (Data API v3)</strong>
            {settings.youtube.connected && (
              <span className="pill pill-ready"><CheckCircle2 size={12} /> {settings.youtube.channelTitle || 'Подключён'}</span>
            )}
          </div>
          <div className="field-grid">
            <div className="field">
              <label>Google Client ID</label>
              <input className="input" value={ytClientId} onChange={(e) => setYtClientId(e.target.value)} />
            </div>
            <div className="field">
              <label>Google Client Secret {settings.youtube.hasClientSecret ? '✓' : ''}</label>
              <input type="password" className="input" value={ytClientSecret} onChange={(e) => setYtClientSecret(e.target.value)} placeholder="Оставьте пустым, если уже сохранён" />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openOAuth('youtube')}>
              <ExternalLink size={14} /> Подключить через Google OAuth
            </button>
            {settings.youtube.connected && (
              <button type="button" className="btn btn-sm" onClick={() => disconnect('youtube')}>Отключить</button>
            )}
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: '0.9rem' }}>Instagram Reels (Meta Graph API)</strong>
            {settings.instagram.connected && (
              <span className="pill pill-ready"><CheckCircle2 size={12} /> @{settings.instagram.username || settings.instagram.igUserId}</span>
            )}
          </div>
          <div className="field-grid">
            <div className="field">
              <label>Meta App ID</label>
              <input className="input" value={igAppId} onChange={(e) => setIgAppId(e.target.value)} />
            </div>
            <div className="field">
              <label>Meta App Secret {settings.instagram.hasAppSecret ? '✓' : ''}</label>
              <input type="password" className="input" value={igAppSecret} onChange={(e) => setIgAppSecret(e.target.value)} />
            </div>
            <div className="field">
              <label>IG Business User ID (или подхватится через OAuth)</label>
              <input className="input" value={igUserId} onChange={(e) => setIgUserId(e.target.value)} />
            </div>
            <div className="field">
              <label>Access Token (ручной ввод, опционально)</label>
              <input type="password" className="input" value={igAccessToken} onChange={(e) => setIgAccessToken(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openOAuth('instagram')}>
              <ExternalLink size={14} /> Подключить через Meta OAuth
            </button>
            {settings.instagram.connected && (
              <button type="button" className="btn btn-sm" onClick={() => disconnect('instagram')}>Отключить</button>
            )}
          </div>
        </div>

        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: '0.9rem' }}>TikTok (Content Posting API v2)</strong>
            {settings.tiktok.connected && (
              <span className="pill pill-ready"><CheckCircle2 size={12} /> Подключён</span>
            )}
          </div>
          <div className="field-grid">
            <div className="field">
              <label>TikTok Client Key</label>
              <input className="input" value={ttClientKey} onChange={(e) => setTtClientKey(e.target.value)} />
            </div>
            <div className="field">
              <label>TikTok Client Secret {settings.tiktok.hasClientSecret ? '✓' : ''}</label>
              <input type="password" className="input" value={ttClientSecret} onChange={(e) => setTtClientSecret(e.target.value)} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => openOAuth('tiktok')}>
              <ExternalLink size={14} /> Подключить через TikTok OAuth
            </button>
            {settings.tiktok.connected && (
              <button type="button" className="btn btn-sm" onClick={() => disconnect('tiktok')}>Отключить</button>
            )}
          </div>
        </div>
      </div>

      <div className="dialog-foot">
        <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>Закрыть</button>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
          {saving ? 'Сохранение...' : 'Сохранить настройки'}
        </button>
      </div>
    </dialog>
  );
}
