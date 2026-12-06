import fs from 'node:fs/promises';

export function getYouTubeAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export async function exchangeYouTubeCode({ clientId, clientSecret, code, redirectUri }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'YouTube OAuth error');
  return data;
}

export async function refreshYouTubeToken({ clientId, clientSecret, refreshToken }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'YouTube refresh error');
  return data;
}

export async function fetchYouTubeChannel(accessToken) {
  const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return '';
  const data = await res.json();
  return data.items?.[0]?.snippet?.title || '';
}

export async function uploadYouTubeShort({ filePath, title, description, hashtags = [], privacyStatus = 'public', youtubeConfig, onTokenRefresh }) {
  if (!youtubeConfig?.accessToken && !youtubeConfig?.refreshToken) {
    throw new Error('YouTube аккаунт не подключен (нет OAuth токена в Настройках).');
  }

  let accessToken = youtubeConfig.accessToken;
  if ((!accessToken || Date.now() >= (youtubeConfig.expiresAt || 0) - 60_000) && youtubeConfig.refreshToken) {
    const refreshed = await refreshYouTubeToken({
      clientId: youtubeConfig.clientId,
      clientSecret: youtubeConfig.clientSecret,
      refreshToken: youtubeConfig.refreshToken,
    });
    accessToken = refreshed.access_token;
    if (onTokenRefresh) {
      await onTokenRefresh({
        accessToken,
        expiresAt: Date.now() + Number(refreshed.expires_in || 3600) * 1000,
      });
    }
  }

  const tags = [...new Set([...hashtags.map((h) => h.replace(/^#/, '')), 'Shorts'])];
  const fullDesc = `${description || ''}\n\n${hashtags.includes('#shorts') || hashtags.includes('#Shorts') ? hashtags.join(' ') : [...hashtags, '#Shorts'].join(' ')}`.trim();
  const safeTitle = (title || 'New Short #Shorts').slice(0, 100);

  const fileBuf = await fs.readFile(filePath);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(fileBuf.byteLength),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: safeTitle,
          description: fullDesc,
          tags,
          categoryId: '22',
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      }),
    },
  );

  if (!initRes.ok) {
    const errText = await initRes.text();
    throw new Error(`YouTube init upload ${initRes.status}: ${errText.slice(0, 300)}`);
  }

  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube не вернул upload location URL');

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(fileBuf.byteLength),
    },
    body: fileBuf,
  });

  const putData = await putRes.json().catch(() => ({}));
  if (!putRes.ok) {
    throw new Error(`YouTube upload ${putRes.status}: ${JSON.stringify(putData).slice(0, 300)}`);
  }

  return {
    videoId: putData.id,
    url: `https://youtube.com/shorts/${putData.id}`,
  };
}
