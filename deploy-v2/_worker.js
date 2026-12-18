/* PlateauBreaker — Cloudflare Pages advanced-mode worker (dashboard zip upload).
 *
 * DEPLOYMENT COPY: this file merges functions/_lib/hevy.js,
 * functions/api/config.js, functions/api/oauth/callback.js and
 * functions/api/hevy/[[path]].js into a single root _worker.js, because
 * dashboard direct uploads do not compile the functions/ directory.
 * Keep this file in sync with functions/ whenever the API logic changes.
 *
 * Secrets come ONLY from environment variables:
 *   HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, HEVY_REDIRECT_URI
 * Tokens are stored in httpOnly cookies, never exposed to frontend JS.
 * Static assets are served via env.ASSETS (Pages advanced mode). */

const TOKEN_URL = 'https://hevy.com/api/token';
const API_BASE = 'https://api.hevyapp.com/v1';

/* ---- shared helpers (from functions/_lib/hevy.js) ---- */

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function tokenCookies(accessToken, refreshToken, expiresInSec) {
  const base = 'Path=/; HttpOnly; Secure; SameSite=Lax';
  const cookies = [
    `pb_access=${encodeURIComponent(accessToken)}; ${base}; Max-Age=${expiresInSec || 3600}`,
  ];
  if (refreshToken) {
    cookies.push(`pb_refresh=${encodeURIComponent(refreshToken)}; ${base}; Max-Age=${30 * 24 * 3600}`);
  }
  return cookies;
}

function clearTokenCookies() {
  const base = 'Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
  return [`pb_access=; ${base}`, `pb_refresh=; ${base}`];
}

async function exchangeCode(env, code) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      client_id: env.HEVY_CLIENT_ID,
      client_secret: env.HEVY_CLIENT_SECRET,
      redirect_uri: env.HEVY_REDIRECT_URI,
    }),
  });
  if (!res.ok) throw new Error('token exchange failed: ' + res.status);
  return res.json();
}

async function refreshTokens(env, refreshToken) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: env.HEVY_CLIENT_ID,
      client_secret: env.HEVY_CLIENT_SECRET,
    }),
  });
  if (!res.ok) throw new Error('token refresh failed: ' + res.status);
  return res.json();
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

/* ---- GET /api/config (from functions/api/config.js) ----
   Only the client_id (public) and redirect URI are exposed, never the secret. */

function handleConfig(env) {
  const configured = Boolean(env.HEVY_CLIENT_ID && env.HEVY_CLIENT_SECRET && env.HEVY_REDIRECT_URI);
  return json({
    configured,
    clientId: configured ? env.HEVY_CLIENT_ID : null,
    redirectUri: configured ? env.HEVY_REDIRECT_URI : null,
  });
}

/* ---- GET /api/oauth/callback (from functions/api/oauth/callback.js) ----
   Hevy redirects here after the user authorizes. We exchange the code for
   tokens server-side (client_secret stays in env), store tokens in httpOnly
   cookies, and bounce back to the app. */

async function handleOAuthCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const error = url.searchParams.get('error');
  const origin = url.origin;

  if (error || !code) {
    return Response.redirect(`${origin}/?error=${encodeURIComponent(error || 'missing_code')}`, 302);
  }
  if (!env.HEVY_CLIENT_ID || !env.HEVY_CLIENT_SECRET || !env.HEVY_REDIRECT_URI) {
    return Response.redirect(`${origin}/?error=oauth_not_configured`, 302);
  }
  try {
    const tokens = await exchangeCode(env, code);
    const headers = new Headers({ Location: `${origin}/?connected=1` });
    for (const c of tokenCookies(tokens.access_token, tokens.refresh_token, tokens.expires_in)) {
      headers.append('Set-Cookie', c);
    }
    return new Response(null, { status: 302, headers });
  } catch (e) {
    return Response.redirect(`${origin}/?error=token_exchange_failed`, 302);
  }
}

/* ---- POST /api/oauth/disconnect (from functions/api/oauth/disconnect.js) ----
   Clears the token cookies; tokens are never stored server-side. */

function handleDisconnect(request) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const c of clearTokenCookies()) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify({ disconnected: true }), { status: 200, headers });
}

/* ---- /api/hevy/* (from functions/api/hevy/[[path]].js) ----
   Authenticated proxy to https://api.hevyapp.com/v1/*
   Examples:
     GET  /api/hevy/workouts?page=1&pageSize=10
     GET  /api/hevy/user/info
     POST /api/hevy/routines            (create routine, modify-routine scope)
   Access token comes from the httpOnly cookie; on 401 we refresh once and retry. */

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

async function handleHevyProxy(request, env, path) {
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

/* ---- router ---- */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/config') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return handleConfig(env);
    }
    if (pathname === '/api/oauth/callback') {
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405);
      return handleOAuthCallback(request, env);
    }
    if (pathname === '/api/oauth/disconnect') {
      return handleDisconnect(request);
    }
    if (pathname === '/api/hevy' || pathname.startsWith('/api/hevy/')) {
      const rawPath = pathname.slice('/api/hevy/'.length);
      let path = rawPath;
      try {
        path = rawPath.split('/').map(decodeURIComponent).join('/');
      } catch (e) {
        /* keep raw path; the allowlist check will reject it */
      }
      return handleHevyProxy(request, env, path);
    }

    // Everything else: static assets bundled with the Pages deployment.
    return env.ASSETS.fetch(request);
  },
};
