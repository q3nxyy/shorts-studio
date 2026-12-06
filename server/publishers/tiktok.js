import crypto from 'node:crypto';
import fs from 'node:fs/promises';

export function generatePkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString('hex');
  // TikTok Desktop/Web PKCE expects lowercase hex-encoded SHA-256 for code_challenge
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('hex');
  return { codeVerifier, codeChallenge };
}

export function getTikTokAuthUrl({ clientKey, redirectUri, state, codeChallenge }) {
  const params = new URLSearchParams({
    client_key: clientKey,
    response_type: 'code',
    scope: 'user.info.basic,video.publish,video.upload',
    redirect_uri: redirectUri,
    state,
  });
  if (codeChallenge) {
    params.set('code_challenge', codeChallenge);
    params.set('code_challenge_method', 'S256');
  }
  return `https://www.tiktok.com/v2/auth/authorize/?${params.toString()}`;
}

export async function exchangeTikTokCode({ clientKey, clientSecret, code, redirectUri, codeVerifier }) {
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });
  if (codeVerifier) body.set('code_verifier', codeVerifier);

  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error_description || data.error || 'TikTok OAuth error');
  return data;
}

export async function fetchTikTokProfile(accessToken) {
  try {
    const res = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data = await res.json();
    return data?.data?.user?.display_name || '';
  } catch {
    return '';
  }
}

export async function refreshTikTokToken({ clientKey, clientSecret, refreshToken }) {
  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error_description || data.error || 'TikTok refresh error');
  return data;
}

export async function publishTikTokVideo({ filePath, caption, privacyLevel = 'SELF_ONLY', tiktokConfig, onTokenRefresh }) {
  if (!tiktokConfig?.accessToken && !tiktokConfig?.refreshToken) {
    throw new Error('TikTok аккаунт не подключен (нет OAuth токена в Настройках).');
  }

  let accessToken = tiktokConfig.accessToken;
  if ((!accessToken || Date.now() >= (tiktokConfig.expiresAt || 0) - 60_000) && tiktokConfig.refreshToken) {
    const refreshed = await refreshTikTokToken({
      clientKey: tiktokConfig.clientKey,
      clientSecret: tiktokConfig.clientSecret,
      refreshToken: tiktokConfig.refreshToken,
    });
    accessToken = refreshed.access_token;
    if (onTokenRefresh) {
      await onTokenRefresh({
        accessToken,
        refreshToken: refreshed.refresh_token || tiktokConfig.refreshToken,
        expiresAt: Date.now() + Number(refreshed.expires_in || 86400) * 1000,
      });
    }
  }

  const fileBuf = await fs.readFile(filePath);
  const size = fileBuf.byteLength;

  const initPayload = {
    post_info: {
      title: (caption || '').slice(0, 2200),
      privacy_level: privacyLevel,
      disable_duet: false,
      disable_comment: false,
      disable_stitch: false,
    },
    source_info: {
      source: 'FILE_UPLOAD',
      video_size: size,
      chunk_size: size,
      total_chunk_count: 1,
    },
  };

  let initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify(initPayload),
  });

  let initData = await initRes.json();
  let uploadMode = 'direct_post';

  // Unaudited / Sandbox apps cannot Direct Post publicly; try Inbox Draft Upload (`video.upload`)
  if (
    initData.error?.code === 'unaudited_client_can_only_post_to_private_accounts' ||
    String(initData.error?.message || '').includes('content-sharing-guidelines')
  ) {
    uploadMode = 'inbox_draft';
    initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        source_info: initPayload.source_info,
      }),
    });
    initData = await initRes.json();
  }

  if (!initRes.ok || initData.error?.code !== 'ok') {
    const code = initData.error?.code || '';
    const msg = initData.error?.message || `TikTok init error ${initRes.status}`;
    if (code === 'spam_risk_too_many_pending_share') {
      throw new Error(
        'TikTok лимит черновиков (макс. 5 за 24ч): во «Входящих» TikTok уже скопилось 5 неопубликованных видео. Откройте TikTok на телефоне → Входящие → опубликуйте или удалите черновики (либо скачайте MP4 кнопкой рядом).',
      );
    }
    if (code === 'unaudited_client_can_only_post_to_private_accounts' || msg.includes('content-sharing-guidelines')) {
      throw new Error(
        `TikTok отклонил API-загрузку (${code || 'Sandbox/Unaudited'}): пока приложение NarezkiClipStudio26 не прошло App Review на developers.tiktok.com, TikTok запрещает автопостинг на открытые (публичные) аккаунты. Для Playerok аккаунт закрывать нельзя — используйте кнопку «Скачать MP4» рядом и загрузите вручную, либо отправьте приложение на App Review в TikTok Developers.`,
      );
    }
    throw new Error(code ? `${code}: ${msg}` : msg);
  }

  const { publish_id: publishId, upload_url: uploadUrl } = initData.data;
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(size),
      'Content-Range': `bytes 0-${size - 1}/${size}`,
    },
    body: fileBuf,
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error(`TikTok upload ${putRes.status}: ${errText.slice(0, 250)}`);
  }

  return {
    publishId,
    uploadMode,
    url: 'https://www.tiktok.com/',
  };
}
