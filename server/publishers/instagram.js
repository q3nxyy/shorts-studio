export function getInstagramAuthUrl({ appId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement',
    response_type: 'code',
    state,
  });
  return `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
}

export async function exchangeInstagramCode({ appId, appSecret, code, redirectUri }) {
  const tokenParams = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    client_secret: appSecret,
    code,
  });
  const res = await fetch(`https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Meta OAuth error');

  const accessToken = data.access_token;
  const pagesRes = await fetch(
    `https://graph.facebook.com/v21.0/me/accounts?fields=instagram_business_account{id,username}&access_token=${encodeURIComponent(accessToken)}`,
  );
  const pagesData = await pagesRes.json();
  const igAccount = pagesData.data?.find((p) => p.instagram_business_account)?.instagram_business_account;
  return {
    accessToken,
    igUserId: igAccount?.id || '',
    username: igAccount?.username || '',
  };
}

export async function publishInstagramReel({ publicVideoUrl, caption, instagramConfig }) {
  if (!instagramConfig?.accessToken || !instagramConfig?.igUserId) {
    throw new Error('Instagram Business аккаунт не подключен (укажите Access Token и IG User ID в Настройках).');
  }
  if (!publicVideoUrl?.startsWith('https://')) {
    throw new Error(
      `Instagram Graph API требует публичный HTTPS URL файла (сейчас: ${publicVideoUrl || 'localhost'}). Укажите Public Base URL (например, Cloudflare Tunnel / ngrok) в Настройках или используйте готовый Экспорт-пак.`,
    );
  }

  const createRes = await fetch(`https://graph.facebook.com/v21.0/${instagramConfig.igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      media_type: 'REELS',
      video_url: publicVideoUrl,
      caption,
      share_to_feed: true,
      access_token: instagramConfig.accessToken,
    }),
  });
  const createData = await createRes.json();
  if (!createRes.ok || !createData.id) {
    throw new Error(createData.error?.message || 'Не удалось создать Reels контейнер');
  }

  const containerId = createData.id;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const statusRes = await fetch(
      `https://graph.facebook.com/v21.0/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(instagramConfig.accessToken)}`,
    );
    const statusData = await statusRes.json();
    if (statusData.status_code === 'FINISHED') break;
    if (statusData.status_code === 'ERROR') {
      throw new Error(`Instagram processing error: ${statusData.status || 'ERROR'}`);
    }
  }

  const pubRes = await fetch(`https://graph.facebook.com/v21.0/${instagramConfig.igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      creation_id: containerId,
      access_token: instagramConfig.accessToken,
    }),
  });
  const pubData = await pubRes.json();
  if (!pubRes.ok || !pubData.id) {
    throw new Error(pubData.error?.message || 'Ошибка публикации Reels');
  }

  return {
    mediaId: pubData.id,
    url: `https://www.instagram.com/reel/`,
  };
}
