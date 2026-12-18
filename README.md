# PlateauBreaker — AI Coach for Hevy 📈

> Your bench has stalled for 8 weeks. PlateauBreaker shows you the evidence — and writes the fix straight back into Hevy.

Built for the **Hevy Labs Hackathon** (Best AI & Agents + Best Data Visualization).
AI-assisted development was used to build this project, as explicitly allowed by the competition rules.

**▶ Live demo: https://plateau-breaker-dx2.pages.dev/** — full experience with demo data, no login needed. Connect a Hevy account to see your own analysis.

## What it does

Most lifters don't need more motivation — they need to know **which lift stalled, since when, and what to change**. PlateauBreaker:

1. **Connects to Hevy via OAuth** and reads your full workout history.
2. **Analyzes every lift**: estimated 1RM trend (Epley formula), weekly training volume, muscle-group set balance, and consistency/streaks.
3. **Detects plateaus with evidence**: a lift is flagged when its best e1RM over the last 4 weeks hasn't beaten the prior best. The chart shades the "plateau zone" and every verdict shows the numbers behind it — no black box.
4. **Coach engine gives specific actions**:
   - *Plateau* → 1-week deload at 90% + variation swap (e.g. Paused Bench) + double-progression rebuild, with exact kg targets.
   - *Regressing* → fatigue intervention (cut volume ~40%, keep intensity, retest).
   - *Slowing* → add a back-off set or accessory before it fully stalls.
   - *Progressing* → simple +2.5 kg push; don't fix what works.
5. **Generates your next session** targeting the most-stalled lift, tops up undertrained muscle groups, and **writes it back to Hevy as a routine** (`POST /v1/routines`) in one click. Not connected? Copy the plan as text.

### Demo mode (no login needed)

Connected with a brand-new Hevy account that has **no workouts yet**? That is a success state, not an error: the badge shows *Connected to Hevy · demo preview*, you get a friendly prompt to log a few sessions, and the demo data stays on screen meanwhile. The **Disconnect** button ends the session (token cookies are cleared; nothing is stored server-side). Returning visitors with a live session are reconnected silently.

The app ships with **16 weeks of realistic demo training data** (60 sessions, 13 lifts, a baked-in story: bench + overhead press plateaued, squat progressing, arms undertrained). Every chart, recommendation and the plan generator work fully in Demo mode, so judges can evaluate the complete experience without a Hevy account. Clicking *Connect Hevy* on an unconfigured deployment degrades gracefully with an explanation instead of an error page.

## Tech

- **Frontend**: vanilla JS + hand-rolled SVG charts. Zero build step, zero dependencies, works offline after first load.
- **Backend**: Cloudflare Pages Functions (free tier, no credit card):
  - `GET /api/config` — public OAuth config (client_id only; the secret never leaves the server).
  - `GET /api/oauth/callback` — exchanges the authorization code for tokens server-side, stores them in `httpOnly` cookies.
  - `POST /api/oauth/disconnect` — clears the token cookies (complete disconnect; no server-side storage).
  - `/api/hevy/*` — authenticated proxy to `https://api.hevyapp.com/v1/*` with an endpoint allowlist and automatic token refresh on 401.
- **Analytics core** (`public/analytics.js`) is pure functions shared between browser and Node tests.

## Run locally

Demo mode only (no Hevy credentials needed):

```bash
npm run dev          # python3 http.server on http://localhost:8788
```

Full stack including OAuth functions (requires a Hevy OAuth app, see below):

```bash
cp .dev.vars.example .dev.vars   # fill in your credentials
npm run dev:full                 # wrangler pages dev on http://localhost:8788
```

Tests:

```bash
npm test             # node --test — analytics, plateau detection, plan generation
```

## Deploy to Cloudflare Pages (free, no card)

### Option A — Wrangler CLI

1. Create a free Cloudflare account and install Wrangler: `npm i -g wrangler`, then `wrangler login`.
2. Deploy: `npm run deploy`
   (equivalent to `wrangler pages deploy public --project-name plateau-breaker`).
   The `functions/` directory is picked up automatically.
3. Your live URL will be `https://plateau-breaker.pages.dev` (or similar). Demo mode works immediately.
4. Set the three environment variables (below) in **Pages project → Settings → Variables and Secrets** (or `wrangler pages secret put <NAME>`), then redeploy so they take effect.

### Option B — Dashboard zip upload (no CLI)

Dashboard direct uploads do **not** compile the `functions/` directory, so this repo keeps a merged single-file copy of the backend at `deploy-v2/_worker.js` (Pages advanced mode; keep it in sync with `functions/`). Build the upload package with the six root files and upload it as a new Production deployment in the Pages project:

```bash
cd public && zip ../plateau-breaker-v3.zip index.html styles.css app.js analytics.js demo-data.js
cd .. && zip plateau-breaker-v3.zip -j deploy-v2/_worker.js
```

Then set the three environment variables in **Settings → Variables and Secrets** (`HEVY_CLIENT_SECRET` as an encrypted Secret) and upload the zip once more so the variables take effect. This is how the live demo above is deployed.

## Hevy OAuth app setup

1. Register a Hevy account, then create a developer/OAuth app in the Hevy developer portal.
2. **Redirect URI** — this must match exactly, character for character:
   - Production: `https://<your-pages-domain>/api/oauth/callback`
   - Local full-stack dev: `http://localhost:8788/api/oauth/callback`
   (If the portal allows multiple redirect URIs, add both; otherwise create the app with the production URI and test OAuth on the deployed site.)
3. Request these scopes: `read-workout`, `read-routine`, `modify-routine`, `read-exercise`, `read-body-measurement`. (The connected badge shows your username via `GET /v1/user/info` when available and degrades gracefully without it.)
4. Copy the client ID/secret into environment variables:

   | Variable | Value |
   |---|---|
   | `HEVY_CLIENT_ID` | OAuth app client ID |
   | `HEVY_CLIENT_SECRET` | OAuth app client secret (server-only) |
   | `HEVY_REDIRECT_URI` | Must equal the redirect URI registered in step 2 |

5. Note: a new OAuth app works for the first 10 Hevy accounts without review — enough for judges. Apply for wider access through the developer portal before public launch.

### How the OAuth flow works here

```
Browser ──▶ hevy.com/oauth/authorize?client_id&redirect_uri&state&scope
Hevy    ──▶ /api/oauth/callback?code=...        (Pages Function)
Function──▶ POST hevy.com/api/token             (code + client_secret, server-side)
Function──▶ Set-Cookie: pb_access / pb_refresh  (httpOnly, Secure, SameSite=Lax)
Browser ──▶ /api/hevy/workouts                  (proxy adds Bearer token, refreshes on 401)
```

Access tokens live ~1 hour; the proxy refreshes transparently using the refresh-token cookie (30 days). Nothing is stored in a database — no user data persists server-side.

## Project structure

```
hevy-labs-coach/
├── public/                  # static frontend (deploy output)
│   ├── index.html
│   ├── styles.css           # dark UI
│   ├── app.js               # rendering, charts, OAuth connect, write-back
│   ├── analytics.js         # pure analytics + coach engine (tested)
│   └── demo-data.js         # deterministic 16-week demo history
├── functions/               # Cloudflare Pages Functions
│   ├── _lib/hevy.js         # token exchange/refresh, cookies
│   └── api/
│       ├── config.js        # GET /api/config
│       ├── oauth/callback.js
│       ├── oauth/disconnect.js
│       └── hevy/[[path]].js # authenticated API proxy (endpoint allowlist)
├── deploy-v2/_worker.js     # merged backend copy for dashboard zip deploys
├── tests/                   # analytics + worker tests (node --test)
├── wrangler.toml
├── .dev.vars.example        # credential placeholders (never commit real values)
└── package.json
```

## Submission checklist (Hevy Labs)

- [x] Live link deployed: https://plateau-breaker-dx2.pages.dev/ — Demo mode verified working without login
- [x] Hevy OAuth app created; production redirect URI registered; env vars set; Connect flow tested end-to-end with a real account (including the empty-account state)
- [ ] Public code repository (this project) with this README
- [ ] Three screenshots, suggested:
  1. Hero + stat cards with the plateau headline ("Bench Press has stalled for ~8 weeks")
  2. e1RM trend chart with the shaded plateau zone + lift-by-lift plateau scan table
  3. Coach recommendations + generated next session with the "Write to Hevy as routine" button
- [ ] Official Hevy Labs submission form completed before **2027-01-16 23:59 PST**

## Privacy & safety

- Client secret and tokens never reach frontend JavaScript.
- The API proxy only forwards an allowlist of Hevy endpoints.
- No database, no analytics trackers, no stored user data.
- Coach advice is training guidance, not medical advice; loads are suggestions to adjust by RPE.
