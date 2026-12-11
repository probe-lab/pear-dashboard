# pear-dashboard <a name="pear-dashboard"></a>

> Dashboard for opt-in metrics from Pear app installs

A desktop app that shows the metrics of one Pear app. It reads the totals that the [pear-metrics-collector]s of the app write. It can also be a collector itself, and then it shows the samples of a single install. The install side is [pear-metrics].

This package is in early development. It has five dashboards, a page for the installs, a read-only browser of the totals database and a setup page. See [Show the metrics of an app](#totals) for how to run it. It is built on the [hello-pear-electron] template, and the rest of this README is still the manual of that template:

- Peer-to-Peer Over-the-Air updates with update-restart
- Embedded [bare][bare] runtime workers
- Application storage management
- Staged deployment pipeline with multisig production releases

## Show the metrics of an app <a name="totals"></a>

Pear Dashboard has two modes:

| Mode                    | Needs                           | What the dashboard does                                                                                                                                      |
| ----------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Read only               | The read token of the app       | Reads the totals that the collectors of the app write. It gets them from the blind peers in the token, also while no collector is online. It writes nothing. |
| Collect on this machine | The `collector.json` of the app | Is one more collector of the app while it is open. It reads the logs of the installs, counts totals and writes them to the shared database.                  |

The collector prints the read token at `pear-metrics-collector init`, and again with `pear-metrics-collector tokens`. `collector.json` is in the storage directory of the collector, by default `~/.pear/metrics/<name>`.

The install needs the folders `pear-metrics` and `pear-metrics-collector` next to this one, because the collector is a local dependency for now. npm installs it as a copy (see `.npmrc`) and does not refresh that copy by itself. After a change in the collector, remove `node_modules/pear-metrics-collector` and `node_modules/pear-metrics`, then run the install again.

```sh
npm run install:mac   # macOS
npm run install:all   # Windows and Linux
npm start
```

### Setup

At the first start, the Setup page shows. Pick the mode, then paste the read token or pick the `collector.json` file. The page says if the value is valid and how many blind peers hold the totals. `Start` saves the setup and opens the database. Open the Setup page again to change the setup later.

The dashboard saves the setup as `setup.json` in its storage directory and uses it at each start. In collect mode this file holds a copy of `collector.json`, with the collector secret key. On macOS and Linux only the owner can read the file. The content of `collector.json` does not get to the window: the main process reads the file and gives it to the worker.

Two flags skip the Setup page, for tests. They win over the saved setup, and they are not saved:

```sh
npm start -- --read <read token>
npm start -- --collector <path to collector.json>
```

A token on the command line shows in the process list of the machine. Without a flag and without a saved setup, the dashboard uses `metrics.readToken` in `package.json`, if it is set. Do not commit the token, and do not put it into `pear.json`. The read token is a secret in the sealed scenario, and each peer of the app can read the files in the staged drive.

### Collect mode

In collect mode the dashboard does what a collector does (see the collector's README):

- It announces itself on the DHT topic of the app, and installs connect to it.
- It stores the logs of the installs in its storage directory and keeps their entries for 7 days.
- It becomes a writer of the shared totals database. A collector that can write must be online at its first start. Until one adds it, the side bar says "not a writer yet", and the dashboard keeps its totals for later.
- The dashboards also show the totals that it counted and did not write yet, such as while it is not a writer. These totals have only the samples that it read, and the total of a period that runs now is not complete. The day that runs has no such total: counting it reads all sample rows of the day. The side bar says how many totals are only on this machine. Other dashboards get them after the collector writes them.
- After it was closed for up to 24 hours, it reads the samples that it missed from a blind peer or from another collector.

Each install connects to up to three collectors, and a collector keeps the log of each install. Do not use collect mode for an app with many installs: read only is for that.

### Pages

The side bar lists the pages and says if the dashboard is connected, which mode it has, and when the newest total starts.

| Page     | Shows                                                                     |
| -------- | ------------------------------------------------------------------------- |
| Overview | Installs, samples, DHT requests and event loop lag                        |
| DHT      | Requests, timeout rate, hole punches, NAT types and firewalled DHT nodes  |
| Swarms   | Client and server connections, and the share of client connects that open |
| Runtime  | Event loop lag p50 and p99, also per platform                             |
| Fleet    | Installs per version, platform and process                                |
| Installs | The installs that this collector accepted, and one install over time      |
| Database | The rows of the database and one row in full                              |
| Setup    | The mode and its values                                                   |

Above the charts of a dashboard, pick the time range (1 hour to 90 days), the step (5 minutes, 1 hour or 1 day, or automatic) and filters for the version, platform and process. The DHT and Swarms dashboards also pick one DHT node or swarm, such as `game`. These settings are in the URL of the window, and they stay when you go to another dashboard. A step without a total is a gap in the line. A step that is not final has a hollow dot, because its total can still grow. That is while the step runs, and in the grace time after it, when the collector still counts late samples: 1 day for a step of 1 day, and 1 hour for the other steps.

The collector writes a total per 5 minutes, per hour and per day, and each step of a chart shows one of these totals. The collector writes a total after its period is over. Until then, a step of 1 hour or 1 day adds up the shorter totals in it: the hour that runs has its 5 minutes, the day that runs its hours and the 5 minutes of the hour that runs. Counters, such as requests and connections, add up exactly. Installs cannot be added up over time, so such a step shows the most installs in any of its shorter totals until the collector writes the total. The same applies to firewalled DHT nodes and NAT types. For event loop lag, such a step has the median of the p50 values and the largest p99.

The Installs page needs collect mode: the totals hold no data of a single install. It lists the installs by their log key, the one with the newest sample first. Click an install to see when it was accepted, its newest sample in full, and three charts over 1 hour to 7 days: event loop lag, DHT requests with timeouts, and connections. The charts come from the samples in the log of the install. The dashboard has the entries that it read while it was open, and it asks a blind peer or another collector for older ones. A step with no sample is a gap in the line. `Refresh` loads the list and the install again. This data stays on this machine.

The Database page shows the totals database as directories: `agg/<version>/<platform>/<process>/<length>/<start>` for the totals, with the length `5m`, `1h` or `1d`, and `writer/<key>` for each collector that writes. In collect mode, it also shows the rows that stay on this machine, as the collector's terminal does: `inst/`, `samples/`, `dirty/` and `counted`. Click a row to see it. The back button of the mouse goes one level up: from a row to its directory, and from a directory to its parent. `Refresh` loads the directory and the row again. A total also shows its group, its period in local time and the number of samples it counts. The page only reads.

To try it on one machine, run `npm run dev:network` in the folder of the collector and follow what it prints (see "Try it locally" in the collector's README). Then pass the bootstrap node of that network, with the read token or with the `collector.json` of that collector:

```sh
npm start -- --read <read token> --bootstrap 127.0.0.1:<port>
npm start -- --collector ../pear-metrics-collector/collector/collector.json --bootstrap 127.0.0.1:<port>
```

## Table of Contents

- [Show the metrics of an app](#totals)
- [Related Repositories](#related-repositories)
- [OS Support](#os-support)
- [Requirements](#requirements)
- [Terminology](#terminology)
- [Development](#development)
  - [Install](#install)
  - [Start](#start)
- [Architecture](#architecture)
  - [Updates](#updates)
  - [Storage](#storage)
  - [Workers](#workers)
- [Peer-to-Peer Deployments](#deployments)
- [CI Configuration](#ci-configuration)
- [Store Submissions](#store-submissions)
  - [Flathub](#flathub)
  - [Snap](#snap)
- [Scripts](#scripts)
- [Troubleshooting](#troubleshooting)

## Related Repositories <a name="related-repositories"></a>

Pear has official templates for desktop, terminal, short-lived CLI, and mobile apps. See [Start from a template][from-a-template] to compare them and pick the one that matches what you're shipping.

## OS Support <a name="os-support"></a>

- macOS
- Linux
- Windows

## Requirements <a name="requirements"></a>

- `npm` via [Node.js][nodejs]
- [`pear`][pear-docs] - `npx pear`

## Terminology <a name="terminology"></a>

- **OTA** - Over-the-Air. Data delivery without manual intervention
- **OTA Updates** - Direct software updates to running applications without manual reinstallation
- **P2P** - Peer-to-Peer. Direct point-to-point communication between machines/devices without central servers
- **application drive** - the [Hyperdrive][hyperdrive] behind a Pear application
- **deployment folder** - the build directory output by `pear build` which is then staged
- **multisig** - a co-signing protocol requiring a quorum of signers before writes can be committed. This cryptographically binds project integrity to collective sign-off
- **pear link** - a [link format][pear-link-format] for addressing peer-to-peer applications
- **quorum** - the minimum number of signers needed to commit a multisig write
- **release lines** - parallel deployment streams at different stability levels
- **seeding** - exposing a drive to peers for discovery and download
- **vendor signing** - signing distributables with OS-level certificates so they run on other machines without quarantine e.g. Apple notarization, Windows code signing
- **versioned link** - a pear link of the form `pear://<fork>.<length>.<key>` where fork, length and key correspond to [core.fork][hypercore-fork], [core.length][hypercore-length], and [core.key][hypercore-key] of the [Hypercore][hypercore] behind the [Hyperdrive][hyperdrive] behind the Pear application

## Development <a name="development"></a>

### Install <a name="install"></a>

On Windows and Linux:

```sh
npm run install:all
```

On macOS:

```sh
npm run install:mac
```

### Start <a name="start"></a>

Start app in development mode:

```sh
npm start
```

When running locally, updates are turned off to avoid the built application being swapped from local development when there is an update.

To enable updates for testing update flow in local development use

```sh
npm start -- --updates
```

## Architecture

The application architecture is tightly scoped to handling P2P OTA Updates, running embedded [Bare][bare] workers and facilitating [Peer-to-Peer Deployment](#deployments) flows.

### Updates <a name="updates"></a>

An update occurs when a seeded application drive is written to.

When an update occurs, the instance will emit two events `updating` and `updated`.

```js
pear.updater.on('updating', () => {
  // update view to indicate updating in progress
})
```

```js
pear.updater.on('updated', () => {
  // update view to indicate application updated
})
```

#### Disabling Updates <a name="disabling-updates"></a>

Pass `--no-updates` flag to disable updates per application run.

To disable updates as an application default, ensure that the package.json is spread into the options (`{...pkg, ...}`) and set the `updates` field to `false`:

```json
{
  "version": "1.0.0",
  "updates": false
  ...
}
```

#### Runtime Update Flow <a name="runtime-update-flow"></a>

A running application checks for updates on startup and when its application drive receives new data. After the first 60 seconds of startup, detected updates are scheduled with a randomized delay of up to 1 hour by default to spread update traffic across peers. This can be configured with the updater's `delay` option.

A running application will receive `updating` and `updated` events, which are sent to the electron renderer
process via `bridge.onPearEvent()`. After receiving the `updated` event, the `bridge.applyUpdate()` method is called. This swaps the current application path with a path to the updated application build and then removes the old application from disk. So once the application is restarted, the application path contains the new build therefore the updated application is executed on restart.

### Storage <a name="storage"></a>

A storage dir is used for persistence of peer-to-peer/local data. In development this defaults to `<tmpdir>/pear/<name>`.

In Production this is per OS:

- Mac: `~/Library/Application Support/<name>`
- Linux: `~/.config/<name>`
- Windows: `%USERPROFILE%\AppData\Local\<name>`

The `dir` option defines where peer-to-peer storage should be kept.

The `pear.storage` property holds a path to application storage, this value should be passed as to [`Corestore`][corestore] as its `storage` argument.

The `--storage` flag can be passed to use custom storage for multiple running instances. This allows for local end-to-end peer-to-peer flow.

In development custom storage can be passed as so:

```sh
npm start -- --storage /tmp/custom/storage
```

To start again without the state of the last run, remove the storage dir. `npm run clean` removes the development storage dir, and `npm run clean -- /tmp/custom/storage` removes a custom one.

#### Setting Storage for Additional Instances <a name="additional-instances"></a>

The storage dir holds a [`Corestore`][corestore] and may hold application corestores. Running an application with a different storage location means using a separate `Corestore`, just like an app running on another machine would be using a separate `Corestore`.

An additional application instance can be run with the following (per OS).

##### macOS <a name="additional-instances-macos"></a>

```sh
open -n <name>.app --args --storage /tmp/custom/storage
```

##### Linux <a name="additional-instances-linux"></a>

```sh
./<name>.AppImage --storage /tmp/custom/storage
```

##### Windows <a name="additional-instances-windows"></a>

```sh
.\<name>.exe --storage C:\tmp\custom\storage
```

### Workers <a name="workers"></a>

The idea is to put application peer-to-peer code into a main worker that then acts as a local backend for the application view layer.

```js
const IPC = pear.run('./workers/main.js', [pear.storage])
IPC.on('data', (data) => {
  console.log('data from worker', data)
})
IPC.write('hello')
```

The `workers/main.js` would then be executed with an embedded Bare runtime.

The other side of the IPC stream can be accessed inside the worker as `Bare.IPC`.

Note how `pear.storage` is passed in as the first argument, this can be accessed via `Bare.argv[2]`.

```js
const Corestore = require('corestore')
const storage = Bare.argv[2]

Bare.IPC.on('data', (data) => console.log(data.toString()))

Bare.IPC.write('Hello from worker')

const corestore = new Corestore(storage)
//.. do more with corestore..
```

## Peer-to-Peer Deployments <a name="deployments"></a>

Use the [`pear`][pear-docs] CLI to deploy applications.

The full release flow — stage, provision, and multisig — plus the Foundational Steps, release lines, and per-OS build/signing details now live in the Pear docs:

- [Deploy your application](https://docs.pears.com/how-to/operate-an-app/manual-deployment/deployment) — the eight Foundational Steps, command by command
- [Release pipeline](https://docs.pears.com/explanation/deployment-releasing-apps-p2p) — why stage, provision, and multisig exist and how they chain together
- [Build desktop distributables](https://docs.pears.com/how-to/operate-an-app/build-and-package/build-desktop-distributables) — macOS, Windows, and Linux signing and notarization

The Foundational Steps bootstrap the deployment and then feed into the repeating release cycle:

```mermaid
graph TD
    subgraph Link Setup
        T(0. Touch & Seed) --> U(1. Set upgrade link)
    end

    U -.-> V

    V(2. Version) --> Make(3. Make Distributables)
    Make --> Build(4. Build Deployment Directory)
    Build --> Stage(5. Stage)
    Stage -->|iterate| V
    Stage -->|stable| Prov(6. Provision)
    Prov -->|assessed| Req(7d. Prepare Request)
    Req --> Sign(7e. Sign)
    Sign --> Verify(7f. Verify)
    Verify --> Commit(7g. Commit)
    Commit --> Live[Production Live]
    Live -->|next release| V

    K(7a. Create Signing Keys) --> C(7b. Create Multisig Config)
    Prov -->|setup| C
    C --> L(7c. Set upgrade to Multisig Link)
    L --> Req
```

## CI Configuration <a name="ci-configuration"></a>

Create a GitHub environment (Settings -> Environments) named `release`. Run the `Build Release` workflow to build in CI. This workflow requires these secrets for signed builds:

| Secret                    | Platform | Notes                                                       |
| ------------------------- | -------- | ----------------------------------------------------------- |
| `CERTIFICATE_P12`         | `darwin` | Base64 export of Developer ID Application `.p12`            |
| `CERTIFICATE_PASSWORD`    | `darwin` | Password used to export the `.p12`                          |
| `MAC_CODESIGN_IDENTITY`   | `darwin` | e.g. `Developer ID Application: Name (TEAMID)`              |
| `APPLE_ID`                | `darwin` | Apple Developer account email                               |
| `APPLE_PASSWORD`          | `darwin` | App-specific password (not the account password)            |
| `APPLE_TEAM_ID`           | `darwin` | Membership details at <https://developer.apple.com/account> |
| `WINDOWS_CERT_PFX_BASE64` | `win32`  | Base64 export of Windows `.pfx`                             |
| `WINDOWS_CERT_PASSWORD`   | `win32`  | Password for the Windows `.pfx`                             |

- macOS signing requires an [Apple Developer Program](https://developer.apple.com) membership.
- Windows certificate 'subject' must match the `Publisher` in [AppxManifest.xml](build/AppxManifest.xml).
- Linux builds are not signed, no configuration needed.

## Store Submissions <a name="store-submissions"></a>

Applications built from this template can also be distributed through platform-specific application stores.

### Flathub <a name="flathub"></a>

Flathub packages applications as Flatpaks. This section covers preparing a Flatpak manifest and submitting releases for review.

Fork the [flathub repository](https://github.com/flathub/flathub) in your GitHub organization, clone it and create a branch targeting the `new-pr` branch of the repository:

```sh
$ git clone git@github.com:<org>/flathub.git
$ cd flathub
$ git checkout -b my-app-submission -t new-pr
```

Create these files in the flathub directory:

- metainfo file using the [appstream web form](https://www.freedesktop.org/software/appstream/metainfocreator/#/), like [`com.pears.HelloPear.metainfo.xml`](./flatpak/com.pears.HelloPear.metainfo.xml)
- Flatpak YAML file, like [`com.pears.HelloPear.yml`](flatpak/com.pears.HelloPear.yml)

#### Testing

Install the Flatpak tools:

```sh
$ sudo apt install flatpak
$ flatpak remote-add --if-not-exists --user flathub https://dl.flathub.org/repo/flathub.flatpakrepo
$ flatpak install flathub org.flatpak.Builder
```

In the project directory, [build](https://docs.pears.com/how-to/operate-an-app/build-and-package/build-desktop-distributables#linux) the app and serve the generated Flatpak artifacts over HTTP:

```sh
$ python3 -m http.server --directory out/make/
```

In the `flatpak` directory, build and install the Flatpak:

```sh
$ flatpak run --command=flathub-build org.flatpak.Builder --disable-rofiles-fuse com.pears.HelloPear.yml
$ flatpak install --user ./repo com.pears.HelloPear
```

Repeat the build command after making any changes to the manifest.

Launch the application from your desktop environment or run it from the CLI:

```sh
$ flatpak run com.pears.HelloPear
```

Uninstall using:

```sh
$ flatpak uninstall com.pears.HelloPear
$ rm -rf ~/.var/app/com.pears.HelloPear
```

If the builds take up too much memory, clear these build files from the `flatpak` directory:

```sh
$ rm -rf builddir repo .flatpak-builder
```

After confirming that the Flatpak works:

- Upload the Flatpak artifacts to a publicly accessible location with versioned URLs like [this site](https://static.keet.io/downloads/) and update the artifact links in the Flatpak YAML.
- For verification, upload an empty file to your app website `https://<app-website>/.well-known/org.flathub.VerifiedApps.txt`.
- Open a PR on the [flathub repository](https://github.com/flathub/flathub) from your branch for submission, like [this PR](https://github.com/flathub/flathub/pull/8716).
- Address all the review comments.
- Comment `bot, build` to test building the Flatpak on the Flathub CI.
- Once the submission is accepted, the Flathub maintainers create a repository in the flathub organization with the changes from the submission branch, like [this repository](https://github.com/flathub/io.keet.Keet).
- Log in to the [Flathub Developer Portal](https://flathub.org/en/developer-portal) to manage the app and complete the verification by copying the token from this page to the app website `https://<app-website>/.well-known/org.flathub.VerifiedApps.txt`.
- In a few hours, the app should be available on Flathub, like [this app](https://flathub.org/en/apps/io.keet.Keet).

If the app doesn't show up on Flathub:

- If the Flathub bot opens an issue on the repository containing build errors, address it.
- If it's unrelated, comment `bot, retry` or open an issue in [Flathub](https://github.com/flathub/flathub/issues) for assistance from the maintainers.
- Follow the build status at <https://builds.flathub.org>. App-specific build status is available at `https://builds.flathub.org/status/<app-id>`.

To automate the Flathub bot to open PRs when new versions of the app are available on the website, follow [this guide](https://github.com/flathub-infra/flatpak-external-data-checker/#changes-to-flatpak-manifests) and set up the external data checker on the `type: archive` source like this depending on the format of the app site contents:

```yml
x-checker-data:
  type: html
  url: https://static.keet.io/downloads/
  version-pattern: href="((?:\d+\.)+\d+)/"
  url-template: https://static.keet.io/downloads/$version/Keet-arm64-flatpak.tar.gz
```

Flathub's central external data checker GitHub Action runs every 4 hours via a cron job. You can avoid this delay by opting out of that workflow and adding a "Check for updates" button to the GitHub Actions tab. To do this, use the [example workflow](https://github.com/flathub/io.keet.Keet/blob/master/.github/workflows/update.yml), replacing the Flatpak YAML filename with yours and add the [flathub.json](https://github.com/flathub/io.keet.Keet/blob/master/flathub.json) file to your repository.

### Snap <a name="snap"></a>

Snap packages applications for Linux and distributes them through the Snap Store. This section covers preparing a Snap package, testing it locally and publishing releases to the Snap Store.

Install the Snap tools:

```sh
$ snap install snapcraft --classic
$ snap install lxd
$ sudo usermod -a -G lxd $USER
$ sudo lxd init --auto
```

In the project directory, [build](https://docs.pears.com/how-to/operate-an-app/build-and-package/build-desktop-distributables#linux) the app. This will create a `.snap` package in the `out/make` directory.

Install the Snap:

```sh
$ snap install out/make/hellopear_1.0.0_arm64.snap --devmode
```

After making changes to the Snap configuration, rebuild the application and reinstall the generated Snap.

Launch the application from your desktop environment or run it from the CLI:

```sh
$ hellopear
```

Uninstall using:

```sh
$ snap remove hellopear
```

If the builds take up too much memory, clean the build container:

```sh
$ cd out
$ snapcraft clean
```

Refer to the [Electron Forge Snap Maker documentation](https://github.com/holepunchto/electron-forge-maker-snap) to configure the Snap.

After confirming that the Snap works:

- Create your developer account in <https://login.ubuntu.com/> and log in.
- Log in from your terminal with `snapcraft login`.
- Register your Snap using [the name](https://documentation.ubuntu.com/snapcraft/9.0/how-to/publishing/register-a-snap/#name-your-snap) with `snapcraft register <snap-name>` or `snapcraft register --private <snap-name>` for a private Snap.
- Publish your Snap with `snapcraft upload --release=stable <my-snap>.snap`.
- Check the release status with `snapcraft status <snap-name>`.

Snapcraft will guide you with the next steps if release fails.

Once the Snap has been released, it should be available on the Snap Store `https://snapcraft.io/<snap-name>`:

```sh
$ snap install <snap-name>
$ <snap-name>
```

To automate Snap releases, first create this credentials file:

```sh
$ snapcraft export-login <credentials-filename>
```

Set the contents of the file as a secret in your automation pipeline and authenticate Snap with:

```sh
$ export SNAPCRAFT_STORE_CREDENTIALS=$(cat <credentials-filename>)
```

Upload a new Snap release to the desired channel (for example, `stable`):

```sh
$ snapcraft upload <snap-name>.snap --release stable
```

## Scripts <a name="scripts"></a>

### `npm start` <a name="script-start"></a>

Start app in development mode.

```sh
npm start
```

Uses: `electron-forge start -- --no-updates`

---

### `npm run lint` <a name="script-lint"></a>

Check formatting and linting.

```sh
npm run lint
```

Runs:

- `prettier --check .`
- `lunte`

---

### `npm run format` <a name="script-format"></a>

Auto-format and fix lint issues.

```sh
npm run format
```

Runs:

- `prettier --write .`
- `lunte --fix`

---

### `npm run package` <a name="script-package"></a>

Package app without creating distributables.

```sh
npm run package
```

Runs: `electron-forge package`

---

### `npm run make` <a name="script-make-linux"></a>

Create distributables.

```sh
npm run make
```

Runs: `electron-forge make`

---

## Troubleshooting <a name="troubleshooting"></a>

### App did not update <a name="app-did-not-update"></a>

#### Was the version updated? <a name="check-version-updated"></a>

See [2. Version](https://docs.pears.com/how-to/operate-an-app/manual-deployment/deployment#2-version)

#### Is the upgrade link correct? <a name="check-upgrade-link"></a>

[1. Set upgrade link](https://docs.pears.com/how-to/operate-an-app/manual-deployment/deployment#1-set-the-upgrade-link)

#### Is the app seeded? <a name="check-app-seeded"></a>

The upgrade link must be seeded:

```sh
pear seed <link>
```

#### Was the app seeded after opening the app? <a name="check-seeded-after-open"></a>

Just wait about 15 minutes if there is no rush.

Also add the key to a few always-on seeders. Then there is less dependence on subtleties and this issue won't occur.

Explanation (advanced):

- The client looks for peers who have the key when starting up, and will do another lookup roughly every 15 minutes
- The server announces the key, so clients who look up the key will connect to the server

With the following order of events, the client will not connect to the seeder until its second lookup

- Seeder is offline, and nobody else is seeding
- Client comes online, looks up the key and finds nobody
- Seeder comes online and announces the key
- After about 15 minutes, the client does another lookup, and now connects to the seeder

#### Is the seeder unreachable? <a name="check-seeder-unreachable"></a>

Add the key to a few always-on seeders. Then there is less dependence on the seeder being reachable.

### Recovering from lost write-access <a name="lost-write-access"></a>

Staged and provisioned drives are machine-bound. If data is lost, write access to those keys is lost.

Multisig drives are not machine-bound.

If a stage link is lost, just create a new link and stage to it - update the stage builds.

If a provision key is lost, make a new one using production as the source:

```sh
pear provision <versioned-production-key> <target-key> <versioned-production-key>
```

Then provision to the new prerelease key with stage key as source.

```sh
pear provision <versioned-stage-key> <target-key> <versioned-production-key>
```

Then pass this new provision link to `pear multisig verify` and `pear multisig commit` commands.

### `pear stage` is showing unexpected size increases <a name="stage-size-increases"></a>

#### Is the `pear build` deployment folder inside the app folder? <a name="check-deployment-folder-inside-app"></a>

If the deployment folder ends up in the build and then that ends up in the deployment folder the build inflates each time. When it comes to running `pear stage` it will show file sizes that are unexpectedly large.

Avoid this by never putting the deployment folder into the application folder.

The deployment folder output by `pear build` can be considered as a sort of multi-architecture container.
Think about it as above, external to the project as a deployment artifact instead of inside the project.

Never make deployment folders inside applications:

```sh
pear build ... --package ./my-app/package.json --target ./my-app/my-build # <-- DON'T DO THIS

cd my-app && pear build ... --package ./package.json --target ./my-build # <-- DON'T DO THIS
```

Always make the deployment folder outside of the app-dir:

```sh
pear build ... --package ./my-app/package.json --target ./my-build # <-- do this
```

Or don't use target at all and always run pear build outside of the app folder:

```sh
pear build ... --package ./my-app/package.json # <-- do this
```

That will output a build folder per version e.g. `hello-pear-electron-v1.2.3` creating a deploy folder per deploy. This can be very useful for reviewing any deployment issues and for quickly rolling back to a prior version (i.e. stage -> provision -> multisig from an older build folder).

### `pear multisig commit` errors with `INCOMPATIBLE_SOURCE_AND_TARGET` error

Starting from the second commit, it is technically possible to corrupt the production build e.g. due to accidental interuption. So if a command ever errors with an `INCOMPATIBLE_SOURCE_AND_TARGET` error, never try to work around it. The only safe way to proceed is by creating a new source link using `pear provision`.

```sh
pear touch
```

```sh
pear provision <source-verlink> <touched-link> <production-multisig-link>
```

Where source-verlink is the link used as the source of the original provisioned drive.

Then commit with

```sh
pear multisig commit <touched-link> <request> ...responses
```

<!-- Reference Links -->

[pear-runtime]: https://github.com/holepunchto/pear-runtime
[pear-metrics]: https://github.com/probe-lab/pear-metrics
[pear-metrics-collector]: https://github.com/probe-lab/pear-metrics-collector
[hello-pear-electron]: https://github.com/holepunchto/hello-pear-electron
[electron]: https://www.electronjs.org/
[bare]: https://github.com/holepunchto/bare
[nodejs]: https://nodejs.org
[pear-docs]: https://docs.pears.com
[from-a-template]: https://docs.pears.com/p2p/getting-started/from-a-template/
[hyperdrive]: https://github.com/holepunchto/hyperdrive
[hypercore]: https://github.com/holepunchto/hypercore
[hypercore-fork]: https://github.com/holepunchto/hypercore#corefork
[hypercore-length]: https://github.com/holepunchto/hypercore#corelength
[hypercore-key]: https://github.com/holepunchto/hypercore?tab=readme-ov-file#corekey
[pear-link-format]: https://github.com/holepunchto/pear-link?tab=readme-ov-file#pear-link-format
[corestore]: https://github.com/holepunchto/corestore
[electron-forge-macos-signing]: https://www.electronforge.io/guides/code-signing/code-signing-macos#option-1-using-an-app-specific-password
[apple-app-specific-password]: https://support.apple.com/en-us/102654
[windows-sdk]: https://developer.microsoft.com/en-us/windows/downloads/windows-sdk/
[powershell-install]: https://learn.microsoft.com/en-us/powershell/scripting/install/installing-powershell-on-windows
[msix-signing-guide]: https://learn.microsoft.com/en-us/windows/msix/package/create-certificate-package-signing
