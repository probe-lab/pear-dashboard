# Architecture notes (`electron/`, `renderer/`, `workers/`)

> Read before editing `electron/`, `renderer/`, or `workers/`, or when debugging
> worker spawn, IPC, or startup crashes. Only non-obvious, code-verified facts —
> the code is the reference for everything else. Index: [AGENTS.md](../AGENTS.md).

Renderer (sandboxed) ↔ `window.bridge` (Electron IPC) ↔ main (broker only) ↔ fd-3
FramedStream pipe ↔ Bare worker (`hello-pear-worker`: swarm + corestore + updater,
plus the reader of a collector's totals from `pear-metrics-collector`).
The code is small — read it for the wiring; below are only the non-obvious facts.

- The paparam parse at the top of `electron/main.js` throws on **any** unknown flag
  or positional → packaged app crashes at startup. This also makes Win/Linux deep
  links unreachable (a URL in argv kills the process before the single-instance
  lock; only macOS `'open-url'` works).
- The worker specifier `'/workers/main.js'` is the worker's **identity** — embedded
  in every IPC channel name; must start with `/`; `pear:startWorker` resolves any
  renderer-supplied specifier with **no allowlist**.
- Seven-arg spawn order (`getWorker()` → worker argv): `updates`, `version`,
  `upgrade`, bundle name (`productName`+ext), storage dir, installed app path,
  DHT bootstrap nodes (empty for the public DHT). The first six are a cross-package
  contract with `hello-pear-worker` — wrong-but-parseable orders fail
  silently. (Worker reads at offset +2 on desktop, 0 on mobile/BareKit; the package
  is shared with `pear-mobile` hosts.) In dev the app path arrives as the string
  `null`, so the seventh position does not move.
- The read token never goes into the worker argv (argv shows in the process list):
  main writes `metrics:read <token>` to the pipe at spawn, also with an empty token.
  With `--read` the token is still in the argv of Electron itself; the
  `package.json#metrics.readToken` field avoids that.
- `pear-metrics-collector` is a local `file:` dependency. `.npmrc` sets
  `install-links=true`, so npm installs a copy and dedupes its dependencies; a
  symlink would bring a second corestore and hypercore from the collector's own
  `node_modules`. npm does
  not refresh the copy by itself (a plain install says "up to date"): after a change in
  the collector, remove `node_modules/pear-metrics-collector` and
  `node_modules/pear-metrics`, then install again.
- The worker is a module for cross-platform reuse (desktop + mobile). For a
  single-platform project, copy `hello-pear-worker/index.js` into
  `workers/main.js` and develop it in-project (per that package's README).
- Once the worker is in-project it resolves against **this** `package.json`, not the
  package's — so Node builtins it uses need an `imports` entry (see AGENTS.md
  contracts). A missing entry only fails in a packaged build.
- The renderer has no bundler. `renderer/index.html` loads ECharts with a script
  tag from `../node_modules/echarts/dist/echarts.min.js`, which sets
  `window.echarts`. The path also resolves in the packaged app (asar is off), but
  only while `echarts` is in `dependencies`: the packager drops `devDependencies`.
  The fonts (Inter, Space Mono) load the same way, from the `@fontsource` packages.
- The window follows the look of pears.com (colors and fonts are CSS variables in
  `renderer/style.css`). It has one scheme, a dark one. The charts read their colors
  and fonts from those variables, and draw again when a font has loaded. The
  `--series-*` colors are the dark steps of a palette checked for color blindness;
  the pears.com green fails its lightness band, so it is only for controls.
- The renderer is plain ES modules. `renderer/pages.js` lists the pages of the side
  bar; a dashboard is one data entry in `renderer/dashboards.js` (stat tiles, chart
  panels, value functions over a total), drawn by `renderer/dashboard-view.js`. The
  page and its settings (range, step, filters, browser path) are in the URL hash
  (`renderer/router.js`), and the settings stay when the page changes.
- The metrics logic of the worker is in `lib/metrics-state.js`, not in
  `workers/main.js`: that file is inlined from `hello-pear-worker`, and
  `npm run inline-worker` overwrites it. Only the wiring is there (the bootstrap
  argument, the `MetricsState` object, three pipe messages, close).
- `MetricsState` waits 250 ms after a change before it reads, so the many changes of
  a catch-up give a few states and not hundreds. Each read goes over all `agg/` rows
  (the 5 minutes are the last part of the key, so a range read cannot pick them) and
  keeps them in memory in `lib/totals.js`; only changed rows are parsed again. Each
  read raises `revision` in the state, and the window then asks again for what it
  shows. Series queries are answered from memory, browser queries (`list`, `get`,
  `run`) read the Hyperbee.
- Steps longer than 5 minutes are added up in the worker (`lib/rollup.js`), first
  over the groups of the same 5 minutes, then over the 5 minutes of a step. Only
  counters add up exactly. Installs (and flags and states, which count installs)
  take the largest value over time: the database has no rows per install, so an
  hour cannot count distinct installs. Gauges take the median of the p50 values
  and the largest p99. The chart subtitles say so.
- The browser lists names with one `peek` per name and jumps past each directory
  (`'/'` + 1 is `'0'`), so `agg/<group>/` with thousands of rows lists in pages of 200. Its console runs `pear-metrics-collector/lib/repl.js` without `remove`, so
  `rm` answers "read-only"; `help` is the dashboard's own text.
- The `pkg` IPC call gives the window `package.json` without its `metrics` field, so
  a read token in the file does not reach the renderer.
- `metrics:state` carries `{ token, error, connected, revision, summary }`, with the
  summary from `Totals.summary()` (newest and oldest start, the versions, platforms,
  processes, DHT nodes and swarms in the totals). A series answer is
  `{ from, to, step, series: [{ name, points: [[start ms, total | null]] }] }`.
- Pipe protocol = plain UTF-8 strings in FramedStream frames, matched by exact
  equality, except `metrics:read <token>`, `metrics:state <json>`,
  `metrics:query <json>` and `metrics:answer <json>`, which carry a payload after
  the first space. Every window gets every answer (`sendToAll`), so each window
  starts its query ids at a random number. Unknown →worker strings are answered with
  `unknown-message <string>`; all worker→ strings are forwarded to the renderer.
- `pear:applyUpdate` is hardwired to `'/workers/main.js'`, lazily respawns a dead
  worker, and its promise has no reject/timeout — any failure = renderer hangs.
- `sendToAll` broadcasts every worker channel to **all** windows; nothing restarts
  a crashed worker.
- Per-platform storage dir is chosen in `getWorker()` (dev:
  `<tmpdir>/pear/PearDashboard`). Inside: `pear-runtime/corestore` (the copy of the
  totals is in its `reader` namespace, one part per database key),
  `pear-runtime/next/<length>.<fork>/` (wiped on every updates-enabled launch),
  `app-storage/` (suggested `pear.storage` for app data).
- **A stall is usually the network, not the code, and the two look identical.** An
  update that never arrives, or a peer that never connects, most often means this
  machine is unreachable: `pear seed <link> --json` prints `firewalled` and
  `natType`, and `natType: "Random"` is symmetric NAT, which defeats holepunching
  (`upload.totalBytes` then stays 0 however long it runs). Before debugging app
  logic, connect two bare Hyperswarm instances on a random topic with no app code —
  if that fails, nothing above it can work. Exercise real replication against a
  local `hyperdht/testnet` rather than the public DHT.
