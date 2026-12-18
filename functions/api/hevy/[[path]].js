/* /api/hevy/* — authenticated proxy to https://api.hevyapp.com/v1/*
   Examples:
     GET  /api/hevy/workouts?page=1&pageSize=10
     GET  /api/hevy/user/info
     POST /api/hevy/routines            (create routine, modify-routine scope)
   Access token comes from the httpOnly cookie; on 401 we refresh once and retry. */
import { API_BASE, parseCookies, refreshTokens, tokenCookies, json } from '../../_lib/hevy.js';

// Only proxy the endpoints PlateauBreaker actually uses.
const ALLOWED = [
  /^workouts(\/count)?$/,
  /^exercise_history\/[\w-]+$/,
  /^routines$/,
  /^exercise_templates(\/[\w-]+)?$/,
  /^body_measurements.*$/,
  /^user\/info$/,
];

async function callHevy(path, search, method, body, accessToken) {
  return fetch(`${API_BASE}/${path}${search}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body || undefined,
  });
}

export async function onRequest({ request, env, params }) {
  const path = (params.path || []).join('/');
  if (!ALLOWED.some((re) => re.test(path))) {
    return json({ error: 'endpoint_not_allowed', path }, 403);
  }
  const cookies = parseCookies(request);
  if (!cookies.pb_access && !cookies.pb_refresh) {
    return json({ error: 'not_connected' }, 401);
  }
  const url = new URL(request.url);
  const method = request.method;
  const body = method === 'GET' || method === 'HEAD' ? null : await request.text();

  let res = cookies.pb_access
    ? await callHevy(path, url.search, method, body, cookies.pb_access)
    : null;

  const newCookies = [];
  if ((!res || res.status === 401) && cookies.pb_refresh) {
    try {
      const tokens = await refreshTokens(env, cookies.pb_refresh);
      newCookies.push(...tokenCookies(tokens.access_token, tokens.refresh_token, tokens.expires_in));
      res = await callHevy(path, url.search, method, body, tokens.access_token);
    } catch (e) {
      return json({ error: 'session_expired' }, 401);
    }
  }
  if (!res) return json({ error: 'not_connected' }, 401);

  const headers = new Headers();
  const ct = res.headers.get('Content-Type');
  if (ct) headers.set('Content-Type', ct);
  for (const c of newCookies) headers.append('Set-Cookie', c);
  return new Response(res.body, { status: res.status, headers });
}
