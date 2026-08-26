# Rumi

Real-time Rummikub for you and your friends. Node + WebSocket server holds
the authoritative game state; a canvas-rendered board runs in the browser.
No accounts — create a room, share the link.

Full design writeup (architecture, rules-engine spec, wire protocol,
canvas approach, milestones): see the build plan artifact shared alongside
this repo.

## Structure

```
packages/
  shared/   rules engine + wire protocol (isomorphic TypeScript)
  server/   Fastify + ws, authoritative rooms, JSON snapshot persistence
  client/   Vite + React + <canvas> board
```

## Requirements

- Node 20+
- pnpm (`corepack enable` if you don't have it)

## Develop

```
pnpm install
pnpm dev
```

This runs the server on `:8080` and the Vite dev server on `:5173`
(proxying `/ws`, `/rooms`, `/health` to the server). Open
`http://localhost:5173`, create a room, and open the invite link in a
second tab/browser to play against yourself while testing.

## Test

```
pnpm test        # rules-engine unit + property tests (vitest)
pnpm typecheck    # all three packages
```

The rules engine (`packages/shared/src/commit.ts` and `sets.ts`) is the
part worth trusting most — it's covered by golden scenarios for run/group
validation, joker retrieval, and the initial-meld threshold, plus
property-based tests (fast-check) for meld classification invariants.

## Build & run for real

```
pnpm build                          # builds packages/client/dist
pnpm --filter @rumi/server start    # serves the API, ws, and the built client on :8080
```

Server config via environment variables:

- `PORT` — default `8080`
- `RUMI_SESSION_SECRET` — HMAC secret for seat tokens; **set this in
  production**, the default is a dev-only placeholder
- `LOG_LEVEL` — Fastify logger level, default `info`
- `RUMI_DATA_DIR` — directory for room snapshots, default `<cwd>/data`

Room snapshots are written to `packages/server/data/*.json` so a restart
doesn't lose in-progress games.

## Deploy

The client reads `VITE_API_URL` at build time; when unset everything runs
same-origin (the local full-stack mode above). In production the two run
apart:

- **Server → Koyeb**: the repo's `Dockerfile` builds a slim Node image
  that only runs the API (static client serving is skipped when
  `packages/client/dist` is absent). On the free tier storage is
  ephemeral, so room snapshots don't survive a redeploy. Set
  `RUMI_SESSION_SECRET` in the service env.
- **Client → Vercel**: `vercel.json` builds the Vite bundle
  (`pnpm build`) with `VITE_API_URL` pointing at the Koyeb
  URL (e.g. `https://<service>.koyeb.app`) and serves it as a static SPA
  with `/r/:code` rewrites to `index.html`. The API and WebSocket calls
  go straight to Koyeb cross-origin; the server sets CORS headers.

## What's implemented

- Full Rummikub rules: 106-tile deck, runs/groups, jokers (including
  retrieval), the 30-point initial meld, unrestricted table manipulation
  validated atomically on commit
- Rooms via shareable 4-letter codes, no accounts — a signed seat token in
  `localStorage` restores your rack on refresh/reconnect
- Turn loop with draw/commit, host-started lobby with ready-up, scoring
  and a "play again" rematch flow
- Canvas board with **free placement**: the table is a shared virtual
  surface (1400×900 table units) that fills the viewport. Drop a tile
  anywhere and it stays there as a set of its own; drop it within the snap
  radius of an existing set and it joins that set instead. The snap radius
  is defined in screen pixels and divided by the live zoom scale, so the
  magnetism feels identical at any zoom level or screen resolution.
  Pan by dragging the felt, zoom with the wheel or the +/−/Fit controls,
  shift-drag to move a whole set
- Live client-side validation (invalid sets outline red as you arrange),
  undo/reset, rack sorting, opponent-draft relay
- Disconnect grace period with auto-draw so an offline player doesn't
  stall the table; JSON snapshot persistence survives a server restart

## Deliberately deferred

- Horizontal scaling (rooms are single-process by design — see the plan)
- The accessible DOM mirror for full keyboard/screen-reader play
- Pinch-zoom on touch (wheel and the on-screen zoom controls work today)
- Multi-tile drag, tap-to-move, sound, and animation polish
