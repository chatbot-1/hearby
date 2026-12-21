# Put Hearby online for free

Three free services, one job each:

| Part | Where | Address you get |
| --- | --- | --- |
| Database | TiDB Cloud Starter (MySQL-compatible) | a `…tidbcloud.com` host |
| API (backend/) | Render free web service | `https://hearby-api.onrender.com` |
| Web app (frontend/) | Cloudflare Pages | `https://hearby.pages.dev` |

If a name is taken, the service gives you a slightly different address. Use the address you actually got everywhere below.

Before you start, merge everything into `main` and push it. Render and Cloudflare build from GitHub.

---

## 1. Database: TiDB Cloud

1. Go to **tidbcloud.com** and sign up. GitHub or Google sign-in works, and no card is needed.
2. **Create Cluster**, then pick **Starter** (free).
   - Region: **AWS Singapore (ap-southeast-1)**, next to the Render region in `render.yaml`.
   - Name it `hearby`, then **Create**.
3. Open the cluster, then the **SQL Editor**, and run:
   ```sql
   CREATE DATABASE hearby;
   ```
4. Click **Connect**:
   - Choose **Connect With: General**.
   - Click **Generate Password** and copy it now (it's shown once).
   - Note the **Host** and the **Username**, which looks like `abc123XYZ.root`. The port is **4000**.
5. Put them together. This is your `DATABASE_URL`:
   ```
   mysql://USERNAME:PASSWORD@HOST:4000/hearby
   ```
   If the password contains `@ : / ? #`, generate a new one; those characters break the address.

Hearby creates its own tables on first start. The connection is encrypted automatically.

## 2. API: Render

1. Go to **render.com** and sign up with GitHub.
2. **New**, then **Blueprint**. Pick the `hearby` repo, branch `main`. Render reads [`render.yaml`](render.yaml).
3. Render asks for four values:

   | Key | Value |
   | --- | --- |
   | `DATABASE_URL` | the `mysql://…` line from step 1 |
   | `FRONTEND_URL` | `https://hearby.pages.dev` (fix it in step 4 if Cloudflare gives another) |
   | `SPOTIFY_CLIENT_ID` | your Spotify app's Client ID |
   | `SPOTIFY_REDIRECT_URI` | `https://<your web app address>/auth/spotify/callback` (for example `https://hearby.controlatul.workers.dev/auth/spotify/callback`) |

   `SECRET_KEY` is generated for you. `PRODUCTION=1` and `DEMO_MODE=0` are already set.
4. **Apply**. The first build takes a few minutes.
5. When it says **Live**, open `https://hearby-api.onrender.com/api/health`. You should see `{"ok": true}`.

If the start fails, the **Logs** tab says why in plain words. For example: "DATABASE_URL must point at your MySQL or TiDB database".

## 3. Web app: Cloudflare Pages

1. Go to **dash.cloudflare.com** and sign up.
2. Click **Workers & Pages**, then **Create**.
   - Pick the **Pages** tab, then **Connect to Git** (Import an existing Git repository).
   - Choose the `hearby` repo.
3. Build settings:

   | Setting | Value |
   | --- | --- |
   | Project name | `hearby` |
   | Production branch | `main` |
   | Framework preset | Vite (or React (Vite)) |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Root directory (Advanced) | `frontend` |

4. Under **Environment variables**, add:

   | Name | Value |
   | --- | --- |
   | `VITE_API_URL` | `https://hearby-api.onrender.com` (no slash at the end) |
   | `NODE_VERSION` | `22` |

5. **Save and Deploy**. You get `https://hearby.pages.dev`.

Links such as `/r/ABC123` open the app directly: Pages does this by itself, so no `_redirects` file is needed.

<details>
<summary>If Cloudflare only offers a Worker, not Pages</summary>

1. Use **Import a repository**:
   - Root directory: `frontend`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
2. Add `VITE_API_URL` and `NODE_VERSION` under **Settings, Build, Variables and secrets**. They're needed at build time.

[`frontend/wrangler.jsonc`](frontend/wrangler.jsonc) already makes links open the app. The address ends in `.workers.dev`: use it as `FRONTEND_URL`.
</details>

`VITE_API_URL` is baked in when the app is built. If you change it, redeploy: **Deployments**, then **Retry deployment**.

## 4. Connect the pieces

1. **Render**: if Cloudflare's address isn't exactly `https://hearby.pages.dev`, open the service, then **Environment**, and set `FRONTEND_URL` to the real one. Saving redeploys.
2. **Spotify dashboard** (developer.spotify.com/dashboard): open your app, then **Settings**, then **Edit**.
   - Under **Redirect URIs**, add your web app's address followed by `/auth/spotify/callback` (the same value as `SPOTIFY_REDIRECT_URI` on Render) and **Save**.
   - Spotify sends people back to the web app, which finishes the sign-in with the API in the background. People never open the API's `onrender.com` address, which Chrome's Safe Browsing once flagged as a "Dangerous site".
   - Keep the `127.0.0.1` one so local development still works.
3. **Last.fm** (optional): in Render, add these three. Then redeploy.
   - `LASTFM_API_KEY`
   - `LASTFM_SHARED_SECRET`
   - `LASTFM_CALLBACK_URL=https://hearby-api.onrender.com/api/auth/lastfm/callback`

## 5. Check it

1. Open `https://hearby.pages.dev`. If the API was asleep, a small "Waking up the server…" bar shows for up to a minute, then goes away.
2. Sign in with Spotify. You land on Now.
3. Start a room and copy its link. Open the link in a private window: the room loads.

## 6. See each push go live

Every push to `main` deploys by itself. Two GitHub workflows (in `.github/workflows/`) tell you when it's done:

| Workflow | Runs when | Checks |
| --- | --- | --- |
| **Backend** | `backend/` changed | **Tests** (pytest), then **Live on Render**: waits until `/api/health` reports the new commit |
| **Frontend** | `frontend/` changed | **Build** (type-check and build), then **Live on Cloudflare**: waits until `/version.json` reports the new commit |

Look at the **Actions** tab on GitHub, or the mark next to a commit: a green tick on "Live on …" means the change is online. A red cross on "Live on …" after 10 to 20 minutes means the deploy didn't happen: open that dashboard (Render or Cloudflare) to see why. Pull requests run only the tests and the build.

The site addresses are at the top of each workflow file (`API_URL`, `SITE_URL`). Change them there if the addresses change.

---

## Good to know

- **Sleep.** Render's free API sleeps after 15 minutes with no visitors and takes about a minute to wake. To make that wait shorter:
  - The web app wakes the API the moment anyone opens the landing page.
  - It shows the last data it had while the API wakes.
  - It retries loading by itself.
  - Optional: a free uptime checker that opens `/api/health` every 10 minutes keeps it awake. One service awake all month is about 744 hours, inside Render's 750 free hours.
- **Never change or delete `SECRET_KEY`** on Render. It encrypts the stored Spotify tokens; a new key means everyone connects Spotify again.
- **Updates.** Push to `main` and both Render and Cloudflare rebuild by themselves.
- **Free limits.**
  - Render: 750 hours a month.
  - TiDB: 5 GB and 50 million request units a month; the cluster page shows usage.
  - Cloudflare: unlimited for the web app.
- **Spotify Personal tier.** You plus up to 5 people you add under **User Management** can use Spotify in Hearby. Anyone can still join with a Hearby account and add artists by hand. Anyone Spotify turns away sees a waitlist screen that emails you (the address is in `frontend/src/lib/waitlist.ts`) with their name and Spotify email: add those under **User Management**, then they press "Try again".
- **Redis isn't needed** while there's one API server. If you ever run more, create a free Upstash Redis and set `REDIS_URL` on Render.
- **Local development is unchanged.** Run `python run.py` and `npm run dev`. Leave `VITE_API_URL` unset locally.

## All production settings

**Render (API)**

| Key | Value |
| --- | --- |
| `PRODUCTION` | `1` (set by render.yaml) |
| `SECRET_KEY` | generated by Render, 32+ random characters |
| `DATABASE_URL` | `mysql://USER:PASSWORD@HOST:4000/hearby` |
| `FRONTEND_URL` | `https://hearby.pages.dev` |
| `SPOTIFY_CLIENT_ID` | your Client ID |
| `SPOTIFY_REDIRECT_URI` | `https://<your web app address>/auth/spotify/callback` (for example `https://hearby.controlatul.workers.dev/auth/spotify/callback`) |
| `DEMO_MODE` | `0` |
| `LASTFM_*` | optional, see step 4 |
| `EXTRA_ORIGINS` | optional: more web app addresses, comma separated |
| `CLIENT_IP_HEADER` | leave unset; on Render it's `X-Forwarded-For` by itself |

**Cloudflare (web app)**

| Key | Value |
| --- | --- |
| `VITE_API_URL` | `https://hearby-api.onrender.com` |
| `NODE_VERSION` | `22` |

Production refuses to start with a placeholder `SECRET_KEY` or a SQLite database. Render's disk is wiped on every restart, so SQLite would lose everyone's account.
