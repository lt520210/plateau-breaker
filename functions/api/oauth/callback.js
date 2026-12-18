/* GET /api/oauth/callback?code=...&state=...
   Hevy redirects here after the user authorizes. We exchange the code for
   tokens server-side (client_secret stays in env), store tokens in httpOnly
   cookies, and bounce back to the app. */
import { exchangeCode, tokenCookies } from '../../_lib/hevy.js';

export async function onRequestGet({ request, env }) {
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
