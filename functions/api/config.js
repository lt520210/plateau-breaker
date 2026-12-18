/* GET /api/config — public OAuth config for the frontend.
   Only the client_id (public) and redirect URI are exposed, never the secret. */
import { json } from '../_lib/hevy.js';

export async function onRequestGet({ env }) {
  const configured = Boolean(env.HEVY_CLIENT_ID && env.HEVY_CLIENT_SECRET && env.HEVY_REDIRECT_URI);
  return json({
    configured,
    clientId: configured ? env.HEVY_CLIENT_ID : null,
    redirectUri: configured ? env.HEVY_REDIRECT_URI : null,
  });
}
