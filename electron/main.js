const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const PearRuntime = require('pear-runtime')
const FramedStream = require('framed-stream')

const { isMac, isLinux, isWindows } = require('which-runtime')
const { command, flag } = require('paparam')
const pkg = require('../package.json')
const { name, productName, version, upgrade } = pkg

const protocol = name
const mainWorkerSpecifier = '/workers/main.js'

const workers = new Map()

const appName = productName ?? name

const cmd = command(
  appName,
  flag('--storage <dir>', 'pass custom storage to pear-runtime'),
  flag('--no-updates', 'start without OTA updates'),
  flag('--read <token>', 'read token of the app: show its totals (skips the setup page)'),
  flag(
    '--collector <file>',
    'collector.json of the app: collect on this machine (skips the setup page)'
  ),
  flag('--bootstrap <nodes>', 'DHT bootstrap nodes as host:port,host:port (for a test network)'),
  flag('--no-sandbox', 'start without Chromium sandbox').hide()
)

cmd.parse(app.isPackaged ? process.argv.slice(1) : process.argv.slice(2))

const pearStore = cmd.flags.storage
const updates = cmd.flags.updates
const bootstrap = cmd.flags.bootstrap || ''

if (pearStore) app.setPath('userData', pearStore)

const SETUP_FILE = 'setup.json'
const CHECKED = 'metrics:checked '
const CHECK_TIMEOUT = 5000 // ms

// The setup of the metrics: what the worker opens, and how (see
// lib/metrics-state.js). `source` says where it comes from: 'flag', 'saved'
// (the setup page), 'package' (package.json) or null without a setup.
let current = loadSetup()
// The content of the collector.json that the setup page picked last. It
// stays here: the window gets only its file name.
let picked = null
let checks = 0

ipcMain.on('pkg', (evt) => {
  // The window does not need the read token: only the worker reads with it
  evt.returnValue = { ...pkg, metrics: undefined }
})

// What the setup page shows and does. A collector.json and a saved read
// token never go to the window.
ipcMain.handle('setup:get', () => {
  return { source: current.source, mode: current.setup === null ? null : current.setup.mode }
})
ipcMain.handle('setup:check', (evt, readToken) => {
  return check({ mode: 'read', readToken: String(readToken).trim() })
})
ipcMain.handle('setup:pick', async (evt) => {
  // Where `pear-metrics-collector init` saves the keys. The folder is hidden.
  const dir = path.join(os.homedir(), '.pear', 'metrics')
  const { canceled, filePaths } = await dialog.showOpenDialog(
    BrowserWindow.fromWebContents(evt.sender),
    {
      title: 'Pick the collector.json of the app',
      defaultPath: fs.existsSync(dir) ? dir : undefined,
      properties: ['openFile', 'showHiddenFiles'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    }
  )
  if (canceled || filePaths.length === 0) return null

  const name = path.basename(filePaths[0])
  picked = null
  try {
    picked = readCollector(filePaths[0])
  } catch (err) {
    return { name, ok: false, mode: 'collect', error: err.message }
  }
  return { name, ...(await check({ mode: 'collect', collector: picked })) }
})
ipcMain.handle('setup:apply', async (evt, { mode, readToken }) => {
  if (current.source === 'flag') {
    return { ok: false, mode, error: 'the setup comes from a flag of this start' }
  }

  const setup =
    mode === 'collect'
      ? { mode, collector: picked }
      : { mode: 'read', readToken: String(readToken).trim() }
  const result = await check(setup)
  if (!result.ok) return result

  try {
    saveSetup(setup)
  } catch (err) {
    return { ok: false, mode, error: 'cannot save the setup: ' + err.message }
  }
  current = { source: 'saved', setup }
  picked = null
  getWorker(mainWorkerSpecifier).write('metrics:setup ' + JSON.stringify(setup))
  return result
})

// A flag wins over the setup that the setup page saved, and that one over
// package.json. A flag is not saved.
function loadSetup() {
  if (cmd.flags.collector) {
    try {
      const collector = readCollector(cmd.flags.collector)
      return { source: 'flag', setup: { mode: 'collect', collector } }
    } catch (err) {
      console.error('--collector: ' + err.message)
      app.exit(1)
      return { source: 'flag', setup: null }
    }
  }
  if (cmd.flags.read) return { source: 'flag', setup: { mode: 'read', readToken: cmd.flags.read } }

  try {
    const saved = JSON.parse(fs.readFileSync(path.join(getDir(), SETUP_FILE), 'utf8'))
    return { source: 'saved', setup: saved }
  } catch (err) {
    // No file is the normal case. A file that is not valid JSON is like no
    // setup: the setup page shows, and the next setup replaces the file.
    if (err.code !== 'ENOENT') console.error('cannot read the saved setup: ' + err.message)
  }

  const readToken = pkg.metrics?.readToken || ''
  if (readToken !== '') return { source: 'package', setup: { mode: 'read', readToken } }
  return { source: null, setup: null }
}

// The file holds the read token, and in collect mode a copy of collector.json
// with the collector secret key. Only the owner can read it. Windows has no
// such mode: there the file is as private as the folder of the user.
function saveSetup(setup) {
  const file = path.join(getDir(), SETUP_FILE)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(setup) + '\n', { mode: 0o600 })
  fs.chmodSync(file, 0o600) // a file that was there keeps its mode
}

function readCollector(file) {
  let text = null
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    throw new Error('cannot read ' + file + ' (' + err.code + ')')
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(path.basename(file) + ' is not valid JSON')
  }
}

// Asks the worker if a setup is valid: it has the code that reads the
// tokens. Resolves with the result of MetricsState.check().
function check(setup) {
  const pipe = getWorker(mainWorkerSpecifier)
  const id = ++checks

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      done({ ok: false, mode: setup.mode, error: 'the worker did not answer' })
    }, CHECK_TIMEOUT)

    function onData(data) {
      const message = data.toString()
      if (!message.startsWith(CHECKED)) return
      const answer = JSON.parse(message.slice(CHECKED.length))
      if (answer.id === id) done(answer.result)
    }
    function done(result) {
      clearTimeout(timer)
      pipe.removeListener('data', onData)
      resolve(result)
    }

    pipe.on('data', onData)
    pipe.write('metrics:check ' + JSON.stringify({ id, setup }))
  })
}

function getAppPath() {
  if (!app.isPackaged) return null
  if (isLinux && process.env.APPIMAGE) return process.env.APPIMAGE
  if (isWindows) return process.execPath
  return path.join(process.resourcesPath, '..', '..')
}

function sendToAll(name, data) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(name, data)
  }
}

function shouldUpdate() {
  if (!updates) return false

  if (isWindows) {
    const isMsix = process.windowsStore ?? false
    if (isMsix) {
      return app.isPackaged
    }
    return false
  }

  if (isMac) {
    if (process.mas) {
      return false
    }
    return app.isPackaged
  }

  // TODO: Linux Snap and Flatpak should not update.
  return app.isPackaged
}

// The storage directory of this platform: the store of the updater, the
// store of the metrics and the saved setup are in it
function getDir() {
  if (pearStore) return pearStore
  if (getAppPath() === null) return path.join(os.tmpdir(), 'pear', appName)

  const isSnap = !!process.env.SNAP_USER_COMMON
  const linuxConfigHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return isMac
    ? path.join(os.homedir(), 'Library', 'Application Support', appName)
    : isLinux
      ? isSnap
        ? path.join(process.env.SNAP_USER_COMMON, appName)
        : path.join(linuxConfigHome, appName)
      : path.join(os.homedir(), 'AppData', 'Local', appName)
}

function getWorker(specifier) {
  if (workers.has(specifier)) return workers.get(specifier)
  const appPath = getAppPath()
  const dir = getDir()
  if (pearStore) console.log('pear store: ' + pearStore)

  const extension = isLinux ? '.AppImage' : isMac ? '.app' : '.msix'

  const worker = PearRuntime.run(require.resolve('..' + specifier), [
    shouldUpdate(),
    version,
    upgrade,
    productName + extension,
    dir,
    appPath,
    bootstrap
  ])
  const pipe = new FramedStream(worker)

  // Not a worker argument: those show in the process list of the machine
  if (specifier === mainWorkerSpecifier) {
    pipe.write('metrics:setup ' + JSON.stringify(current.setup))
  }

  function sendWorkerStdout(data) {
    sendToAll('pear:worker:stdout:' + specifier, data)
  }
  function sendWorkerStderr(data) {
    sendToAll('pear:worker:stderr:' + specifier, data)
  }
  function sendWorkerIPC(data) {
    sendToAll('pear:worker:ipc:' + specifier, data)
  }
  function onBeforeQuit() {
    pipe.destroy()
  }
  ipcMain.handle('pear:worker:writeIPC:' + specifier, (evt, data) => {
    return pipe.write(data)
  })
  workers.set(specifier, pipe)
  pipe.on('data', sendWorkerIPC)
  worker.stdout.on('data', sendWorkerStdout)
  worker.stderr.on('data', sendWorkerStderr)
  worker.once('exit', (code) => {
    app.removeListener('before-quit', onBeforeQuit)
    ipcMain.removeHandler('pear:worker:writeIPC:' + specifier)
    pipe.removeListener('data', sendWorkerIPC)
    worker.stdout.removeListener('data', sendWorkerStdout)
    worker.stderr.removeListener('data', sendWorkerStderr)
    sendToAll('pear:worker:exit:' + specifier, code)
    workers.delete(specifier)
  })
  app.on('before-quit', onBeforeQuit)
  return pipe
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#050a06',
    webPreferences: {
      preload: path.join(__dirname, '..', 'electron', 'preload.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true
    }
  })

  const devServerUrl = process.env.PEAR_DEV_SERVER_URL

  if (devServerUrl) {
    await win.loadURL(devServerUrl)
    win.webContents.openDevTools()
    return
  }

  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
}

ipcMain.handle('pear:applyUpdate', () => {
  const pipe = getWorker(mainWorkerSpecifier)

  return new Promise((resolve, reject) => {
    function onData(data) {
      const message = data.toString()

      if (message === 'pear:updateApplied') {
        pipe.removeListener('data', onData)
        resolve()
      }
    }

    pipe.on('data', onData)
    pipe.write('pear:applyUpdate')
  })
})
ipcMain.handle('pear:startWorker', (evt, filename) => {
  getWorker(filename)
  return true
})
ipcMain.handle('app:afterUpdate', () => {
  if (isLinux && process.env.APPIMAGE) {
    app.relaunch({
      execPath: process.env.APPIMAGE,
      args: [
        '--appimage-extract-and-run',
        ...process.argv.slice(1).filter((arg) => arg !== '--appimage-extract-and-run')
      ]
    })
  } else if (!isWindows) {
    app.relaunch()
  }
  app.quit()
})

function handleDeepLink(url) {
  console.log('deep link:', url)
}

app.setAsDefaultProtocolClient(protocol)

app.on('open-url', (evt, url) => {
  evt.preventDefault()
  handleDeepLink(url)
})

const lock = app.requestSingleInstanceLock()

if (!lock) {
  app.quit()
} else {
  app.on('second-instance', (evt, args) => {
    const url = args.find((arg) => arg.startsWith(protocol + '://'))
    if (url) handleDeepLink(url)
  })

  app.whenReady().then(() => {
    createWindow().catch((err) => {
      console.error('Failed to create window:', err)
      app.quit()
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow().catch((err) => {
          console.error('Failed to create window:', err)
        })
      }
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })
}
