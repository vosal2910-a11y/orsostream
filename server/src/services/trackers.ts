import { fetchText } from '../utils/http.js';

export const SIMKL_CLIENT_ID = 'fdc9c9da795fdb1d5fd717f714a8f793d88e86f3ee24a935b8c76d10c21bb36c';
export const PUNCHPLAY_CLIENT_ID = 'ppc_3776d09af94f4f1806dc2188';
export const MAL_CLIENT_ID = '61cb89cdcecd5081238403a22779b624';
export const ANILIST_CLIENT_ID = '57956';

export async function simklNewCode() {
  const body = new URLSearchParams({ client_id: SIMKL_CLIENT_ID, scope: 'media:read media:write' }).toString();
  const txt = await fetchText(`https://api.simkl.com/oauth2/device?client_id=${SIMKL_CLIENT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'OrsoStream/1.0' },
    body
  });
  return JSON.parse(txt);
}

export async function simklCheckCode(deviceCode: string) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    client_id: SIMKL_CLIENT_ID,
    device_code: deviceCode
  }).toString();
  const res = await fetch(`https://api.simkl.com/oauth2/token?client_id=${SIMKL_CLIENT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'OrsoStream/1.0' },
    body
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export async function simklScrobble(opts: {
  token: string;
  action: 'start' | 'pause' | 'stop';
  imdb: string;
  episode?: { season: number; number: number };
  progress: number;
}) {
  const body: Record<string, unknown> = { progress: Math.round(Math.max(0, Math.min(100, opts.progress)) * 100) / 100 };
  const ids = { ids: { imdb: opts.imdb } };
  if (opts.episode) {
    body.show = ids;
    body.episode = opts.episode;
  } else {
    body.movie = ids;
  }
  const res = await fetch(`https://api.simkl.com/scrobble/${opts.action}?client_id=${SIMKL_CLIENT_ID}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.token}`,
      'User-Agent': 'OrsoStream/1.0'
    },
    body: JSON.stringify(body)
  });
  return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
}

export async function punchPlayNewCode() {
  const txt = await fetchText('https://punchplay.tv/api/platform/v1/auth/device/code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'OrsoStream/1.0' },
    body: JSON.stringify({
      client_id: PUNCHPLAY_CLIENT_ID,
      scope: 'profile:read playback:read playback:write history:read history:write'
    })
  });
  return JSON.parse(txt);
}

export async function punchPlayCheckCode(deviceCode: string, deviceId: string) {
  const res = await fetch('https://punchplay.tv/api/platform/v1/auth/device/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'OrsoStream/1.0' },
    body: JSON.stringify({
      client_id: PUNCHPLAY_CLIENT_ID,
      device_code: deviceCode,
      device_id: deviceId,
      device_name: 'Orso Stream (iOS Web)'
    })
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

export async function punchPlayScrobble(opts: {
  token: string;
  action: 'start' | 'pause' | 'resume' | 'stop';
  imdb: string;
  type: 'movie' | 'series';
  episode?: { season: number; number: number };
  progress: number;
}) {
  const payload: Record<string, unknown> = {
    action: opts.action,
    imdb_id: opts.imdb,
    media_type: opts.type === 'series' ? 'episode' : 'movie',
    progress: Math.round(opts.progress)
  };
  if (opts.episode) {
    payload.season = opts.episode.season;
    payload.episode = opts.episode.number;
  }
  const res = await fetch('https://punchplay.tv/api/platform/v1/playback/scrobble', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opts.token}`,
      'User-Agent': 'OrsoStream/1.0'
    },
    body: JSON.stringify(payload)
  });
  return { ok: res.ok, status: res.status };
}

export async function malExchangeCode(code: string, verifier: string, redirectUri: string) {
  const body = new URLSearchParams({
    client_id: MAL_CLIENT_ID,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri
  }).toString();
  const res = await fetch('https://myanimelist.net/v1/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'OrsoStream/1.0' },
    body
  });
  return { ok: res.ok, data: await res.json().catch(() => ({})) };
}

export async function malUpdateProgress(token: string, malId: number, episode: number) {
  const infoRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}?fields=num_episodes,my_list_status`, {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'OrsoStream/1.0' }
  });
  if (!infoRes.ok) return { ok: false };
  const info = (await infoRes.json()) as { num_episodes?: number; my_list_status?: { num_episodes_watched?: number } };
  if ((info.my_list_status?.num_episodes_watched ?? 0) >= episode) return { ok: true, skipped: true };
  const total = info.num_episodes ?? 0;
  const status = total > 0 && episode >= total ? 'completed' : 'watching';
  const patchRes = await fetch(`https://api.myanimelist.net/v2/anime/${malId}/my_list_status`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'OrsoStream/1.0'
    },
    body: new URLSearchParams({ status, num_watched_episodes: String(episode) }).toString()
  });
  return { ok: patchRes.ok };
}

export async function anilistUpdateProgress(token: string, anilistId: number, episode: number) {
  const q1 = `query($id:Int){Media(id:$id,type:ANIME){episodes mediaListEntry{progress status}}}`;
  const r1 = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: q1, variables: { id: anilistId } })
  });
  const d1 = (await r1.json()) as { data?: { Media?: { episodes?: number; mediaListEntry?: { progress?: number } } } };
  const media = d1.data?.Media;
  if (!media || (media.mediaListEntry?.progress ?? 0) >= episode) return { ok: true, skipped: true };
  const total = media.episodes ?? 0;
  const status = total > 0 && episode >= total ? 'COMPLETED' : 'CURRENT';
  const q2 = `mutation($id:Int,$p:Int,$s:MediaListStatus){SaveMediaListEntry(mediaId:$id,progress:$p,status:$s){id}}`;
  const r2 = await fetch('https://graphql.anilist.co', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: q2, variables: { id: anilistId, p: episode, s: status } })
  });
  return { ok: r2.ok };
}
