/* Shared helpers for PlateauBreaker Pages Functions.
   Secrets come ONLY from environment variables:
     HEVY_CLIENT_ID, HEVY_CLIENT_SECRET, HEVY_REDIRECT_URI
   Tokens are stored in httpOnly cookies, never exposed to frontend JS. */

export const TOKEN_URL = 'https://hevy.com/api/token';
export const API_BASE = 'https://api.hevyapp.com/v1';

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export function tokenCookies(accessToken, refreshToken, expiresInSec) {
  const base = 'Path=/; HttpOnly; Secure; SameSite=Lax';
  const cookies = [
    `pb_access=${encodeURIComponent(accessToken)}; ${base}; Max-Age=${expiresInSec || 3600}`,
  ];
  if (refreshToken) {
    cookies.push(`pb_refresh=${encodeURIComponent(refreshToken)}; ${base}; Max-Age=${30 * 24 * 3600}`);
  }
  return cookies;
}

export function clearTokenCookies() {
  const base = 'Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
  return [`pb_access=; ${base}`, `pb_refresh=; ${base}`];
}

export async function exchangeCode(env, code) {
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

export async function refreshTokens(env, refreshToken) {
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

export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}
