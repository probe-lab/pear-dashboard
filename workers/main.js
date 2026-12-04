// https://github.com/holepunchto/hello-pear-worker v1.2.0

const PearRuntime = require('pear-runtime') // pear-runtime on desktop; pear-mobile on mobile
const Hyperswarm = require('hyperswarm')
const Corestore = require('corestore')
const goodbye = require('graceful-goodbye')
const FramedStream = require('framed-stream')
const path = require('bare-path')
const dir = require('bare-storage')
const { isBareKit } = require('which-runtime')
const Reader = require('pear-metrics-collector/lib/reader')
const dhtRequests = require('../lib/dht-requests')

// mobile doesn't have the executable path (argv[0])
// and the worker entry path (argv[1]) in the workers argv‘s
// ... to reuse the same worker in all platforms this logic is needed
const argv = (index) => Bare.argv[index + (isBareKit ? 0 : 2)]

const updaterConfig = {
  updates: argv(0) !== 'false',
  version: argv(1),
  upgrade: argv(2),
  name: argv(3),
  dir: argv(4) || dir.persistent(), // argv[4] is undefined in mobile
  app: argv(5) // argv[5] is undefined in mobile
}

// DHT bootstrap nodes of a test network, as host:port,host:port
const bootstrap = argv(6) ? argv(6).split(',') : undefined

const pipe = new FramedStream(Bare.IPC)
const store = new Corestore(path.join(updaterConfig.dir, 'pear-runtime', 'corestore'))
const swarm = new Hyperswarm({ bootstrap })
const pear = new PearRuntime({ ...updaterConfig, swarm, store })

pear.updater.on('error', (err) => pipe.write('updater-error ' + err.message))

if (updaterConfig.updates !== false) {
  swarm.on('connection', (connection) => store.replicate(connection))
  swarm.join(pear.updater.drive.core.discoveryKey, {
    client: true,
    server: false
  })
}

// An append on the app's drive doesn't check for an update straight away: the
// updater defers it by a random delay of up to an hour (see PearRuntimeUpdater)
// so that a released fleet doesn't hit the seeder all at once. Forward the
// delay so the app can say it is waiting rather than look inert — without it,
// a staged update is indistinguishable from a broken updater for up to an hour.
pear.updater.on('update-scheduled', (delay) => pipe.write('update-scheduled ' + delay))
pear.updater.on('updating', () => pipe.write('updating'))
pear.updater.on('updated', () => pipe.write('updated'))
pear.on('minver-required', () => pipe.write('minver-required')) // for mobile store update notification

// What the window shows. `token` is 'none', 'invalid' or 'ok'. `newest` and
// `points` come from lib/dht-requests.js.
const metrics = { token: 'none', error: null, connected: false, newest: null, points: [] }

// The totals database that the window shows. Today a reader opens it with a
// read token. The code below only needs its rows and an event when they
// change, so another way to open it fits in here.
let totals = null
let reading = null
let changed = false
const READ_WAIT = 250 // ms

function sendMetrics() {
  if (!pipe.destroyed) pipe.write('metrics:state ' + JSON.stringify(metrics))
}

// Reads the rows again after a change. A new copy gets hundreds of changes in
// a second while it catches up, so it waits a moment and reads once for all
// of them.
function readTotals() {
  changed = true
  if (reading !== null) return

  reading = (async () => {
    while (changed && totals !== null && !totals.closing) {
      await new Promise((resolve) => setTimeout(resolve, READ_WAIT))
      changed = false
      Object.assign(metrics, await dhtRequests(totals.bee))
      metrics.error = null
      sendMetrics()
    }
  })()
    .catch((err) => {
      metrics.error = err.message
      sendMetrics()
    })
    .finally(() => {
      reading = null
      if (changed) readTotals()
    })
}

// The token comes over the pipe, not as an argument: arguments show in the
// process list of the machine
async function openTotals(token) {
  if (totals !== null) return
  if (token === '') return sendMetrics()

  try {
    totals = new Reader(store.namespace('reader'), { dht: swarm.dht, token })
  } catch (err) {
    metrics.token = 'invalid'
    metrics.error = err.message
    return sendMetrics()
  }

  metrics.token = 'ok'
  metrics.error = null
  totals.on('update', readTotals)
  totals.on('connect', () => {
    metrics.connected = true
    sendMetrics()
  })
  totals.on('disconnect', () => {
    metrics.connected = false
    sendMetrics()
  })

  try {
    await totals.ready()
    readTotals() // the rows from the last run, before any connection
  } catch (err) {
    metrics.error = err.message
    sendMetrics()
  }
}

goodbye(async () => {
  if (totals !== null) await totals.close()
  await swarm.destroy()
  await pear.close()
  await store.close()
})

pipe.on('data', async (data) => {
  const message = data.toString()
  if (message.startsWith('metrics:read ')) return openTotals(message.slice('metrics:read '.length))
  if (message === 'metrics:get') return sendMetrics()
  if (message !== 'pear:applyUpdate') {
    pipe.write('unknown-message ' + message)
    return
  }

  try {
    await pear.ready()
    await pear.updater.applyUpdate()
    pipe.write('pear:updateApplied')
  } catch (err) {
    pipe.write('pear:updateFailed ' + err.message)
  }
})

pipe.write('Hello from worker')
