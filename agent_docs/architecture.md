# Architecture notes (`electron/`, `renderer/`, `workers/`)

> Read before editing `electron/`, `renderer/`, or `workers/`, or when debugging
> worker spawn, IPC, or startup crashes. Only non-obvious, code-verified facts —
> the code is the reference for everything else. Index: [AGENTS.md](../AGENTS.md).

Renderer (sandboxed) ↔ `window.bridge` (Electron IPC) ↔ main (broker only) ↔ fd-3
FramedStream pipe ↔ Bare worker (`hello-pear-worker`: swarm + corestore + updater,
plus one `Collector` of `pear-metrics-collector`, read-only or collecting).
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
- The setup never goes into the worker argv (argv shows in the process list): main
  writes `metrics:setup <json>` to the pipe at spawn, `null` without a setup, and again
  when the Setup page applies one. With `--read` the token is still in the argv of
  Electron itself; the Setup page and the `package.json#metrics.readToken` field avoid
  that. `--collector` takes a path, so the secret key is never in an argv.
- Main owns the setup. It takes it from a flag, else from `setup.json` in the storage
  directory (written by the Setup page, mode 0600, with a copy of `collector.json` in
  collect mode), else from `package.json`. A setup from a flag is not saved, and the
  Setup page cannot change it in that run. The file dialog for `collector.json` runs in
  main, and main keeps the content: the window gets the file name and the check result.
- Main has no code that reads tokens. To check a setup it asks the worker
  (`metrics:check` → `metrics:checked`, 5 s timeout), and `MetricsState.check()`
  answers without opening anything. The worker then checks again when it opens.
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
  argument, the store of the metrics, the `MetricsState` object, four pipe messages,
  close).
- `MetricsState.setup()` closes the `Collector` that is open and makes a new one, so
  the mode changes while the worker runs. Setups are applied one after another. Each
  one raises `revision`, and the window then drops what it shows. The two modes keep
  separate copies of the totals database in the same store: the read-only copy takes
  finished views, a collector builds each row from the logs, so the first start in
  collect mode is slower.
- Collect mode passes `maxOutage` of 24 hours (the collector's default is 1 hour): the
  window is closed at night, and a sample older than 24 hours counts in no total.
- The swarm has no peer limit (`maxPeers: Infinity`), as in the collector's own
  worker: in collect mode each install is a connection, and at the limit the swarm
  does not connect to another collector again.
- The installs page reads through `lib/installs.js`: the list from the collector's
  `installs` rows (`inst/<log key>/info` and `latest`), the history of one install
  from `Collector.samples()`, which waits up to 3 s for entries that only a peer has.
  It adds the samples up per step in the worker. The first sample of a range has no
  sample before it, so its counters add nothing. A sample is data from an install:
  `lib/installs.js` checks each field that it passes on.
- `MetricsState` waits 250 ms after a change before it reads, so the many changes of
  a catch-up give a few states and not hundreds. Each read goes over all `agg/` rows
  (the start of a period is the last part of the key, so a range read cannot pick a time) and
  keeps them in memory in `lib/totals.js`; only changed rows are parsed again. Each
  read raises `revision` in the state, and the window then asks again for what it
  shows. Series queries are answered from memory, browser queries (`list`, `get`,
  `run`) read the Hyperbee.
- The collector writes totals per 5 minutes, hour and day
  (`agg/<group>/<length>/<period>`). A step reads the longest length that fits in it
  (`source()` in `lib/totals.js`, and the same in `renderer/toolbar.js`): 5m, 1h and
  1d steps show the collector's totals; 15m and 6h steps are added up in the worker
  (`lib/rollup.js`), first over the groups of the same period, then over the
  periods of a step. Only counters add up exactly over time. Installs (and flags
  and states, which count installs) take the largest value over time: the database
  has no rows per install. Gauges take the median of the p50 values and the largest
  p99. Panels with `installs: true` say so in the subtitle for those two steps.
- `renderer/app.js` goes to the Setup page when the state changes to `none` or
  `invalid`, and renders the page that shows again when the mode changes.
- The browser lists names with one `peek` per name and jumps past each directory
  (`'/'` + 1 is `'0'`), so `agg/<group>/` with thousands of rows lists in pages of 200. Its console runs `pear-metrics-collector/lib/repl.js` without `remove`, so
  `rm` answers "read-only"; `help` is the dashboard's own text.
- The `pkg` IPC call gives the window `package.json` without its `metrics` field, so
  a read token in the file does not reach the renderer.
- `metrics:state` carries `{ setup, mode, error, connected, writable, revision,
summary }`. `setup` is `none`, `invalid` or `ok`, `mode` is `read` or `collect`,
  and `writable` says if this collector was added as a writer. The
  summary is from `Totals.summary()` (newest and oldest start, the versions, platforms,
  processes, DHT nodes and swarms in the totals, and `pending`: the number of totals
  that are not in the database yet). In collect mode the totals also have the ones
  from `Collector.pending({ running: ['5m', '1h'] })`, without the day that runs,
  which reads all sample rows of the day: a pending total replaces a row with fewer samples. A
  `sample` event reads them again after 5 s, because the count reads all sample rows. A series answer is
  `{ from, to, step, series: [{ name, points: [[start ms, total | null]] }] }`.
- Pipe protocol = plain UTF-8 strings in FramedStream frames, matched by exact
  equality, except `metrics:setup <json>`, `metrics:check <json>`,
  `metrics:checked <json>`, `metrics:state <json>`, `metrics:query <json>` and
  `metrics:answer <json>`, which carry a payload after the first space. Every window gets every answer (`sendToAll`), so each window
  starts its query ids at a random number. Unknown →worker strings are answered with
  `unknown-message <string>`; all worker→ strings are forwarded to the renderer.
- `pear:applyUpdate` is hardwired to `'/workers/main.js'`, lazily respawns a dead
  worker, and its promise has no reject/timeout — any failure = renderer hangs.
- `sendToAll` broadcasts every worker channel to **all** windows; nothing restarts
  a crashed worker.
- Per-platform storage dir is chosen in `getWorker()` (dev:
  `<tmpdir>/pear/PearDashboard`). Inside: `pear-runtime/corestore` (the updater),
  `pear-runtime/next/<length>.<fork>/` (wiped on every updates-enabled launch),
  `app-storage/` (the Corestore of the metrics: the copies of the totals, and in
  collect mode the install logs and the rows per install) and `setup.json`. The
  metrics are not in the store of the updater: with updates on, the worker replicates
  that store on each connection of the swarm, and a peer would get the discovery key
  of each open core. A dashboard from before this layout leaves an unused copy of the
  totals in the `reader` namespace of the updater's store.
- **A stall is usually the network, not the code, and the two look identical.** An
  update that never arrives, or a peer that never connects, most often means this
  machine is unreachable: `pear seed <link> --json` prints `firewalled` and
  `natType`, and `natType: "Random"` is symmetric NAT, which defeats holepunching
  (`upload.totalBytes` then stays 0 however long it runs). Before debugging app
  logic, connect two bare Hyperswarm instances on a random topic with no app code —
  if that fails, nothing above it can work. Exercise real replication against a
  local `hyperdht/testnet` rather than the public DHT.
