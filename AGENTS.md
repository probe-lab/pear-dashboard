# AGENTS.md

Pear Dashboard: an Electron app that shows the metrics of one Pear app. It opens the
`Collector` class of `pear-metrics-collector` in one of two modes: read-only (read
token), or as one more collector of the app (`collector.json`). Pages: dashboards, the
installs (collect mode only), a read-only database browser, and the setup. It is built on Holepunch's
`hello-pear-electron` template for Electron apps with **peer-to-peer OTA updates**
(no update server), and the update plumbing is still the template's. Stack:
Electron ^40 + Forge ^7.11 (CommonJS), `pear-runtime` (worker body inlined from the
`hello-pear-worker` package, plus `lib/metrics-state.js` and `lib/installs.js`), ECharts in the window
(no bundler), prettier + lunte.
[README](README.md) = how to run it, then the template's deployment manual
(stage → provision → multisig).

Key fact: **the OTA updater does not run in Electron.** `electron/main.js` only
spawns a Bare sidecar (`workers/main.js`) and pipes bytes; the updater lives in the
worker.

## Commands

npm only — pnpm breaks `forge.config.js` (undeclared hoisted `pear-link`).

```sh
npm start                            # dev, updates OFF
npm start -- --updates               # dev + update download (apply can't work in dev)
npm start -- --storage <dir>         # second instance / custom storage
npm start -- --read <token>          # read-only, skips the Setup page (or package.json#metrics.readToken)
npm start -- --collector <file>      # collect with this collector.json, skips the Setup page
npm start -- --bootstrap <nodes>     # DHT bootstrap nodes of a test network, host:port,host:port
npm run clean                        # remove the dev storage dir (setup, stores)
npm run clean -- <dir>               # remove a custom storage dir
npm run lint                         # prettier --check . && lunte  (= CI)
npm run format                       # prettier --write . && lunte --fix
npm run package                      # → out/PearDashboard-<platform>-<arch>/
npm run make                         # → installers in out/make/
```

`start`/`package`/`make` all fail at the forge gate until `package.json#upgrade`
holds a real key (`pear touch`) or `UPGRADE_KEY` is set — the committed value is a
placeholder. `UPGRADE_KEY` only helps the gate and _packaged_ builds (the hook
rewrites the packaged `package.json`); in dev the running app reads the committed
file, so with the placeholder on disk `npm start` opens the window but the worker
dies on the invalid link at boot (`--no-updates` doesn't prevent this — the
updater parses the link in its constructor). A working dev run needs a
well-formed key committed.

## Contracts: editing one side breaks the other, often silently

- Seven-arg spawn argv order: `getWorker()` in `electron/main.js` ↔ the worker's positional reads
- Specifier `'/workers/main.js'`: renderer ↔ IPC channel names
- Pipe strings `updating`/`updated`/`pear:applyUpdate`/`pear:updateApplied`; FramedStream on both ends
- Pipe strings with a payload after one space: `metrics:setup <json>` (main → worker,
  at spawn and from the Setup page; `null` is no setup), `metrics:check <json>` and
  `metrics:checked <json>` (main ↔ worker, same `id`), `metrics:state <json>`
  (worker → window), `metrics:query <json>` (window → worker) and
  `metrics:answer <json>` (worker → window, same `id`); `metrics:get` asks the worker
  to send the state again
- The setup object (`{ mode: 'read', readToken }` or `{ mode: 'collect', collector }`):
  written by `electron/main.js` (flags, `setup.json`, the Setup page) ↔ read by
  `MetricsState.check()` and `_open()` in `lib/metrics-state.js`
- IPC channels `setup:get`, `setup:check`, `setup:pick`, `setup:apply`:
  `electron/main.js` ↔ `electron/preload.js` ↔ `renderer/setup-view.js`
- A query names an install with `install`, never `id`: `renderer/worker.js` puts the id
  of the query in `id`
- Query types and their arguments: `MetricsState.query()` in `lib/metrics-state.js`
  ↔ `page.query()` calls in `renderer/` (no shared schema, nothing checks it)
- Steps of a series: `STEPS` and `MAX_POINTS` in `lib/totals.js` ↔ the same in
  `renderer/toolbar.js` (a step the worker does not know is an error in each chart)
- `package.json#metrics.readToken` stays empty in git. Order of the setup: a flag
  (`--collector`, then `--read`), then `setup.json` in the storage directory, then
  this field
- A `collector.json` and a saved read token stay in the main process and the worker.
  Nothing sends them to the window: not the state, not an answer, not `setup:get`
- Node builtins used under `workers/` ↔ `package.json#imports`: Bare has no `events`,
  so in-project worker code needs a `{"bare": "bare-events", "default": "events"}`
  entry (hypercore and hyperswarm ship the same map). Dev silently resolves a hoisted
  npm shim, the packaged app prunes it — the worker then dies at boot with
  `MODULE_NOT_FOUND` and the UI shows nothing but a dead backend
- `productName` ↔ `AppxManifest.xml` Identity ↔ CI artifact names ↔ storage dirs
- `AppxManifest.xml` Publisher CN ↔ Windows signing cert (stable across builds)
- `pear.json#multisig`: **any edit = different production key**
- `package.json#version` ↔ generated package metadata (AppImage/Snap/MSIX/Flatpak) ↔ release metadata (metainfo.xml <release>, Flatpak URLs + sha512)

## Boundaries

You are a tool assisting the maintainer, not a substitute for them. Exceptions to
any rule here are the human's call: when a task seems to require one, stop and
surface the conflict instead of working around it. Exceptions are expected to be
rare.

- ✅ **Always:** if your change makes a _descriptive_ statement in AGENTS.md or
  `agent_docs/` false, update the doc and flag it in your summary; if it conflicts
  with a contract or boundary, stop and ask instead — never rewrite a rule to
  legalize your own change
- ✅ **Always:** check worker changes in a packaged build (`npm run package`) —
  Bare resolves modules differently there than in dev, so `npm start` passing
  proves nothing about the worker booting for a user. Work is done when lint
  passes and, for worker changes, the packaged app boots.
- ⚠️ **Ask first:** `pear.json`, `AppxManifest.xml` identity/publisher, new deps,
  electron bumps
- 🚫 **Never:** deployment and publishing (`pear stage`,
  `pear provision`, `pear multisig`, `pear seed`, pushing `v*` tags — that
  triggers npm publish), unless the user explicitly asked for exactly that in
  this session
- 🚫 **Never:** enable asar (breaks worker spawning); add CLI flags/launch surfaces
  without declaring them to paparam in `electron/main.js` (unknown argv crashes the
  packaged app); commit secrets

## Topic docs — match your task, read the doc BEFORE editing that area

Each `agent_docs/` file holds only code-verified facts you cannot deduce from this
repo's sources (cross-package contracts, failure semantics, dependency behavior);
each opens with its own scope statement. Routing:

- Editing `electron/`, `renderer/`, `workers/`, or debugging worker spawn/IPC/startup
  → [`agent_docs/architecture.md`](agent_docs/architecture.md)
- Touching the update flow or update UI, adding P2P data, or debugging missing
  updates → [`agent_docs/updates.md`](agent_docs/updates.md)
- Touching `forge.config.js`, `build/`, `flatpak/`, rebranding, or signing
  → [`agent_docs/packaging.md`](agent_docs/packaging.md)
- Touching `.github/`, or cutting/troubleshooting a release
  → [`agent_docs/releases.md`](agent_docs/releases.md)
