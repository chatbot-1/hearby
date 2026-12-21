# Hearby

Music-based nearby discovery: party rooms you join with a QR code, a time-boxed radar for people around you, taste matching, mutual connects and chat.

- `frontend/`: React 19, Vite, TypeScript
- `backend/`: Python, Flask, SQLAlchemy (SQLite now, MySQL later)

## Run it locally

You need two terminals.

**API** (http://127.0.0.1:5050)

```sh
cd backend
python3 -m venv .venv          # first time only
.venv/bin/pip install -r requirements.txt
cp .env.example .env           # first time only; every value is optional
.venv/bin/python run.py
```

**App** (http://localhost:5173)

```sh
cd frontend
npm install                    # first time only
npm run dev
```

Vite forwards `/api` to the Flask server, so open http://localhost:5173 and create an account.

## Run the backend tests

```sh
cd backend
.venv/bin/pip install -r requirements-dev.txt   # first time only
.venv/bin/python -m pytest
```

Each test runs on a throwaway SQLite file with a fake Spotify, so it never touches `hearby.db`, `.env` or the running server.

## Demo listeners

With `DEMO_MODE=1` (the default), eight demo listeners fill rooms, show up on the radar, accept connects and reply in chat, so you can try everything alone. Set `DEMO_MODE=0` to turn them off.

## Spotify and Last.fm

Both are optional. Without them, people add artists by hand and share a track manually.

- **Spotify:** create an app at developer.spotify.com/dashboard and add the redirect URI `http://127.0.0.1:5050/api/auth/spotify/callback` exactly. Spotify rejects `localhost`. Put the client ID in `SPOTIFY_CLIENT_ID`. Queuing song requests needs the host to have Spotify Premium.
- **Last.fm:** create an API account at last.fm/api/account/create and set `LASTFM_API_KEY` and `LASTFM_SHARED_SECRET`.

## Moving to MySQL

Set `DATABASE_URL=mysql://user:password@host:3306/hearby` in `backend/.env`. Tables are created on start-up. A remote host gets an encrypted connection automatically.

## Going live

[DEPLOY.md](DEPLOY.md) puts Hearby online for free: TiDB Cloud for the database, Render for the API, Cloudflare Pages for the web app.
