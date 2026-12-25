# TaskMan V02

Offline-first task manager PWA built with Vite, React, TypeScript, Dexie, Tailwind CSS, and Workbox.

The app keeps its working data in the browser storage through IndexedDB. There is no backend or account system in the current version.
Task data is not synchronized to an application server and remains in the selected browser profile unless the user explicitly exports it.

## Live App

- Production URL: https://dancing-licorice-4201d3.netlify.app

## Features

- Today workflow with task completion, overdue handling, XP, rewards, and task return counters.
- Projects, Progress, Calendar, Notes, Ledger, Daily Log, Settings, Shop, Skills, and Analytics pages.
- Local notifications/reminders and app badge support where the browser allows it.
- Import/export safety checks for backup restore flows.
- Multiple visual themes, including classic, handwritten, and HUD styles.
- Optional pet companion and experimental Tetris page behind feature flags.
- PWA build with service worker support.

## Stack

- Vite
- React 18
- TypeScript
- Tailwind CSS
- Dexie / IndexedDB
- Workbox via `vite-plugin-pwa`
- Vitest

## Requirements

- Node.js 20 or newer is recommended for Vite 7.
- npm

## Local Development

```bash
npm install
npm run dev
```

The dev server normally opens at:

```text
http://localhost:5173
```

Browser storage is local to the browser profile. If you open the app in a different browser profile, it will not share the same IndexedDB/localStorage data.

## Checks

```bash
npm run typecheck
npm run test:run
npm run build
npm run security:scan
```

`npm run build` runs `typecheck` first and then builds the Vite app into `dist/`.

Run the browser regression tests against a fresh production build with
`npm run test:e2e`. On a new machine, install the test browser once with
`npx playwright install chromium`. To use an installed Google Chrome, set
`PLAYWRIGHT_CHANNEL=chrome` in the test environment.

### Large database check

Run `npm run test:e2e -- e2e/large-dataset.spec.ts --workers=1 --repeat-each=3`
to measure a production build on an isolated origin. Each run creates 5,000
synthetic daily tasks and 50,000 completions over the previous ten days.
It reports milliseconds from reload to the first task (`readyMs`), the number
of initially rendered cards (`initialCards`) and the time to find the last
task by title (`searchMs`). Data generation is outside the timed interval.
Compare medians on the same machine and browser. The test checks the batch
size, search results and history count independently of hardware speed.

## Deploy

See the [build verification notes](docs/build-audit-2026-12-25.md) for the December releases
and the [five-person pilot](docs/pilot-ru.md) for the first-use and offline checks.

[GitHub Actions](.github/workflows/ci.yml) publishes pushes to `main` to the existing
Netlify site after both the application tests and the repository security scan succeed.
Pull requests, other branches and tags cannot deploy. A run for an older commit stops
before upload if `main` has moved on.

The release job downloads the scanned ZIP of the exact `dist/` tested by Playwright.
It checks the artifact digest, sends the ZIP to Netlify and waits for the published
deploy ID. The Netlify deploy title records the Git commit. Vite copies
[`public/_redirects`](public/_redirects) to the ZIP root for SPA routes.

Keep Netlify's own builds stopped and the GitHub `production` environment limited
to the `main` branch. Only the publish step uses its `NETLIFY_AUTH_TOKEN` secret.
If access expires, replace that environment secret and rerun the failed job for
the current tip of `main`. Release artifacts expire after seven days.
After that, rerun the entire workflow to rebuild and retest.

## Repository Hygiene

Generated build output and local artifacts are ignored:

- `node_modules/`
- `dist/`
- `.env*`
- `.codex-snapshots/`
- `pet-runs/`

Keep real backup exports, test data dumps, and secrets out of the repo.
See [SECURITY.md](SECURITY.md) for repository security and incident-response rules.
