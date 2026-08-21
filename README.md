# 🃏 pokerface

A simple, self-hostable, real-time **planning poker** app for team estimation.
No sign-up, no database, no tracking — just share a link and start pointing stories.

Inspired by [planningpokeronline.com](https://planningpokeronline.com), stripped down to the essentials.

## Features

- **Real-time** — everyone sees votes, reveals and resets instantly over WebSockets.
- **No auth** — pick a name, share the room URL, done.
- **Hidden votes** — cards stay face-down until someone reveals.
- **Results** — average and vote distribution, with a consensus nudge.
- **In-memory** — rooms live in RAM and vanish when empty. Nothing is persisted.
- **Single process** — one Node server serves both the API and the web app.
- **Lightweight monorepo** — ~500 lines, three small packages.

## Architecture

```
packages/
  shared/   TypeScript types for the WebSocket protocol (used by both sides)
  server/   Node + ws — in-memory rooms, also serves the built web app
  web/      Vite + React + TypeScript client
```

The client always talks to the same origin at `/ws`. In dev, Vite proxies that
to the server; in production, the server serves the built client and the socket.

## Quick start

Requires **Node 18+** and **pnpm**.

```bash
pnpm install
pnpm build
pnpm start
```

Then open <http://localhost:3000>, create a room, and share the URL with your team.

Set a custom port with `PORT`:

```bash
PORT=8080 pnpm start
```

## Development

Runs the server (`:3000`) and the Vite dev server (`:5173`) with hot reload:

```bash
pnpm dev
```

Open <http://localhost:5173> during development.

## Deployment (split: Railway + Vercel)

The reference deployment runs the **backend on Railway** and the **frontend on
Vercel** at <https://poker.oprimo.dev>.

- **Backend (Railway)** — deploys from [`railway.json`](railway.json). Railway
  builds with Nixpacks, starts `@pokerface/server`, and health-checks `/healthz`.
  Railway assigns a public domain like `pokerface-production.up.railway.app`.
- **Frontend (Vercel)** — deploys from [`vercel.json`](vercel.json): builds only
  `@pokerface/web` and serves `packages/web/dist` with an SPA rewrite. Set the
  build-time env var so the client knows where the backend lives:

  ```
  VITE_WS_URL = wss://<your-railway-domain>/ws
  ```

When `VITE_WS_URL` is unset the client falls back to the same origin, which is
what the all-in-one self-host setup below relies on.

### Continuous deployment

Both services auto-deploy on every push to `main`:

- **Railway** is connected to this GitHub repo (service source → `main`) and rebuilds
  the backend on push. It needs a **Volume** (mounted at `/data`) plus the env vars
  `DATABASE_PATH=/data/pokerface.db` and `JWT_SECRET` so accounts and history persist.
  For a split deployment, also set `ALLOWED_ORIGINS` to your frontend origin (e.g.
  `https://poker.oprimo.dev`) so the API and WebSocket only accept requests from it.
- **Vercel** is connected to the same repo and rebuilds the frontend on push, using the
  `VITE_WS_URL` project env var to reach the backend.

## Self-hosting (all-in-one)

It's a single stateless Node process — deploy it anywhere that runs Node.

**Docker:**

```dockerfile
FROM node:22-alpine
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
EXPOSE 3000
CMD ["pnpm", "start"]
```

Behind a reverse proxy (nginx, Caddy, Traefik), make sure WebSocket upgrades on
`/ws` are forwarded. For a single instance no sticky sessions are needed; if you
scale horizontally you'd need a shared room store (out of scope for this simple app).

## Security

Defense is layered across the request lifecycle:

- **Origin allowlist** — set `ALLOWED_ORIGINS` (comma-separated) to restrict both the
  REST API (CORS) and the WebSocket (anti-CSWSH) to those origins. Unset, any origin is
  accepted (convenient for the all-in-one self-host, where the app is same-origin anyway).
- **Rate limiting** — register/login (20 / 15 min) and room creation (40 / hour) are
  capped per IP; each WebSocket connection is capped at 25 messages/second. Behind a
  proxy the client IP is read from `X-Forwarded-For`.
- **Message limits** — WebSocket frames are capped at 64 KB and HTTP bodies at 1 MB.
- **Security headers** — the self-hosted server sends a strict `Content-Security-Policy`
  plus `X-Frame-Options: DENY` (clickjacking), `X-Content-Type-Options: nosniff`,
  `Referrer-Policy` and `Permissions-Policy`. The Vercel frontend sets the same via
  [`vercel.json`](vercel.json).
- **Session secret** — always set `JWT_SECRET` in production so tokens survive restarts.
- **Input guards** — names, decks and pasted task text are length-clamped, and votes are
  validated against the active deck before they're counted.
- **By construction** — all SQL is parameterized (no injection), auth is a Bearer token
  in a header rather than a cookie (no CSRF), passwords are bcrypt-hashed, and task URLs
  are restricted to `http(s)` so they can't become `javascript:` links.

**Residual risk to be aware of:** anyone with a room's share link can read that room's
rounds and vote history (room IDs are unguessable 10-char tokens, but they are
capability URLs — treat them like secrets). No user email or password data is ever
exposed through the room API.

## Customizing the deck

Edit `DEFAULT_DECK` in [`packages/shared/src/index.ts`](packages/shared/src/index.ts).

## License

MIT — do whatever you like.
