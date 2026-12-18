/* Tests for deploy-v2/_worker.js (Pages advanced-mode deployment copy).
   Mocks env.ASSETS and global fetch; no network, no real credentials. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../deploy-v2/_worker.js';

const ORIGIN = 'https://plateau-breaker-dx2.pages.dev';

function makeEnv(vars = {}) {
  return {
    ...vars,
    ASSETS: {
      async fetch(request) {
        const { pathname } = new URL(request.url);
        return new Response(`asset:${pathname}`, {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      },
    },
  };
}

test('GET /api/config unconfigured -> configured:false, no secrets', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/config`), makeEnv());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { configured: false, clientId: null, redirectUri: null });
});

test('GET /api/config configured -> exposes clientId only, never secret', async () => {
  const env = makeEnv({
    HEVY_CLIENT_ID: 'test-client-id',
    HEVY_CLIENT_SECRET: 'test-secret-value',
    HEVY_REDIRECT_URI: `${ORIGIN}/api/oauth/callback`,
  });
  const res = await worker.fetch(new Request(`${ORIGIN}/api/config`), env);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('test-secret-value'), 'secret must not leak');
  const body = JSON.parse(text);
  assert.equal(body.configured, true);
  assert.equal(body.clientId, 'test-client-id');
  assert.equal(body.redirectUri, `${ORIGIN}/api/oauth/callback`);
});

test('GET /api/hevy/workouts without cookie -> 401 not_connected', async () => {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/hevy/workouts?page=1&pageSize=10`),
    makeEnv(),
  );
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'not_connected');
});

test('non-allowlisted /api/hevy path -> 403 endpoint_not_allowed', async () => {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/hevy/admin/secrets`, {
      headers: { Cookie: 'pb_access=dummy' },
    }),
    makeEnv(),
  );
  assert.equal(res.status, 403);
  const body = await res.json();
  assert.equal(body.error, 'endpoint_not_allowed');
  assert.equal(body.path, 'admin/secrets');
});

test('GET / falls through to env.ASSETS static files', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/`), makeEnv());
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'asset:/');
  const js = await worker.fetch(new Request(`${ORIGIN}/app.js`), makeEnv());
  assert.equal(await js.text(), 'asset:/app.js');
});

test('GET /api/oauth/callback without code -> 302 missing_code', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/oauth/callback`), makeEnv());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), `${ORIGIN}/?error=missing_code`);
});

test('proxy 401 -> refresh once and retry with new token + Set-Cookie', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url) === 'https://hevy.com/api/token') {
      return Response.json({ access_token: 'fresh-access', refresh_token: 'fresh-refresh', expires_in: 3600 });
    }
    if (init.headers?.Authorization === 'Bearer stale-access') {
      return new Response('unauthorized', { status: 401 });
    }
    return Response.json({ workouts: [] });
  };
  try {
    const env = makeEnv({
      HEVY_CLIENT_ID: 'test-client-id',
      HEVY_CLIENT_SECRET: 'test-secret-value',
      HEVY_REDIRECT_URI: `${ORIGIN}/api/oauth/callback`,
    });
    const res = await worker.fetch(
      new Request(`${ORIGIN}/api/hevy/workouts?page=1`, {
        headers: { Cookie: 'pb_access=stale-access; pb_refresh=old-refresh' },
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { workouts: [] });
    assert.equal(calls.length, 3); // stale call, token refresh, retry
    assert.equal(calls[2].init.headers.Authorization, 'Bearer fresh-access');
    const setCookie = res.headers.get('Set-Cookie') || '';
    assert.ok(setCookie.includes('pb_access=fresh-access'));
    assert.ok(setCookie.includes('HttpOnly'));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('POST /api/oauth/disconnect -> clears both token cookies', async () => {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/api/oauth/disconnect`, {
      method: 'POST',
      headers: { Cookie: 'pb_access=abc; pb_refresh=def' },
    }),
    makeEnv(),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { disconnected: true });
  const setCookie = res.headers.get('Set-Cookie') || '';
  assert.ok(setCookie.includes('pb_access=;'));
  assert.ok(setCookie.includes('pb_refresh=;'));
  assert.ok(setCookie.includes('Max-Age=0'));
  assert.ok(setCookie.includes('HttpOnly'));
});

test('GET /api/oauth/disconnect -> 405', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/oauth/disconnect`), makeEnv());
  assert.equal(res.status, 405);
});

test('GET /api/hevy/user/info is allowlisted (401 without cookie, not 403)', async () => {
  const res = await worker.fetch(new Request(`${ORIGIN}/api/hevy/user/info`), makeEnv());
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'not_connected');
});
