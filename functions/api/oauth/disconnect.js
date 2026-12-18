/* POST /api/oauth/disconnect — clear the token cookies so the browser
   session ends. Tokens are never stored server-side, so this is a
   complete disconnect from PlateauBreaker's side. */
import { clearTokenCookies, json } from '../../_lib/hevy.js';

export async function onRequest({ request }) {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const c of clearTokenCookies()) headers.append('Set-Cookie', c);
  return new Response(JSON.stringify({ disconnected: true }), { status: 200, headers });
}
