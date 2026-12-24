# Industry Chain Dashboard

A zero-dependency, single-process Node.js dashboard for daily monitoring of China A-share industry chains. It runs the end-of-day data chain (quotes, fundamentals, events, chip distribution, fund flows), screens short- and medium-term lists every trading day, and serves a desktop + mobile web UI with optional alert push and an AI assistant API.

Chinese display name: **产业链每日监控看板**. GitHub repository name: `industry-chain-dashboard`.

## Highlights

- End-of-day chain (`src/server/close_chain.js`) fetches and freezes quotes, fundamentals, events, chip distribution, and fund flows.
- Screening core computes short-term and medium-term lists and records decisions in a ledger.
- Desktop and mobile dashboards (PWA with service worker), alerts, and an optional AI API.
- Node.js built-in modules only — no npm dependencies.
- Deployment: single process + systemd + nginx reverse proxy; generated data lives under `data/`.

## Requirements

- Node.js 18 or newer (developed and verified on v25)
- Network access for the end-of-day fetch chain

## Quick start

```bash
node server.js 8008          # start on :8008 (HOST=127.0.0.1 restricts to localhost)
npm start                    # same with --expose-gc --max-old-space-size=4096
```

If `data/` is empty on first run, run the end-of-day chain once (needs network):

```bash
node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --list   # list steps
node --expose-gc --max-old-space-size=4096 src/server/close_chain.js          # run all steps (minutes)
```

## Verify

```bash
node test/test_dashboard.js
node test/test_picks.js --fast     # structure / semantics (~20s); the full suite takes ~24 minutes
node tools/pack_deploy.js --check
node scripts/check_requires.js
npm run check                      # full local gate
```

## Documentation

The project documentation is written in Chinese:

- `docs/deploy.md` — deployment and change checklist
- `docs/methodology.md` — measurement rules and findings
- `docs/roadmap.md` — engineering log with measured numbers
- `AGENTS.md` — workspace conventions for AI assistants

## Repository layout

- `server.js` — entry point (HTTP, static files, proxy, close-chain orchestration)
- `src/` — runtime modules: `core/`, `fetch/`, `server/`, `shared/`
- `public/` — desktop and mobile pages, browser scripts, styles, icons
- `data/` — generated data and runtime ledgers (mostly git-ignored)
- `scripts/`, `tools/`, `test/`, `docs/`, `deploy/` — CLI helpers, dev tools, tests, docs, deployment assets

## License

No license has been declared yet (see `license` in `package.json`).
