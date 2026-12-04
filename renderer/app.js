import { createChart } from './chart.js'

const bridge = window.bridge
const decoder = new TextDecoder('utf-8')

const MINUTE = 60_000

document.getElementById('v').innerText += bridge.pkg().version

function showUpdateReady() {
  document.getElementById('v').innerText = 'Update ready!'
  const btn = document.getElementById('update-btn')
  btn.style.display = 'inline-block'
  btn.onclick = async () => {
    btn.disabled = true
    btn.innerText = 'Updating...'
    try {
      await bridge.applyUpdate()
      await bridge.appAfterUpdate()
    } catch (err) {
      document.getElementById('v').innerText = 'Update failed: ' + err.message
      btn.style.display = 'none'
    }
  }
}

function onWorkerUpdaterEvent(name) {
  if (name === 'updating') {
    document.getElementById('v').innerText = 'UPDATING...'
    return
  }
  if (name === 'updated') showUpdateReady()
}

// What the worker last sent with `metrics:state`, see workers/main.js
let metrics = null

const status = document.getElementById('status')
const chart = createChart(document.getElementById('chart'), document.getElementById('empty'))

function showMetrics() {
  if (metrics === null) return

  status.textContent = statusLine(metrics)
  status.classList.toggle('connected', metrics.connected)
  chart.render(metrics.points)
}

function statusLine({ token, error, connected, newest }) {
  if (token === 'none') {
    return 'No read token. Start with --read <token>, or set metrics.readToken in package.json.'
  }
  if (token === 'invalid') return 'The read token is not valid (' + error + ').'

  const parts = [connected ? 'Connected' : 'Not connected']
  if (newest !== null) parts.push('newest total: ' + localTime(newest))
  else if (connected) parts.push('no data yet')
  if (error !== null) parts.push('error: ' + error)
  return parts.join(', ')
}

// Start of the newest total, such as 2026-12-02T10:05 (UTC), in local time.
// With the day if it is not from today.
function localTime(newest) {
  const start = new Date(newest + ':00Z')
  const today = start.toDateString() === new Date().toDateString()
  return start.toLocaleString(undefined, {
    dateStyle: today ? undefined : 'medium',
    timeStyle: 'short'
  })
}

// The 2 hours of the chart end now, also when no new total comes
setInterval(showMetrics, MINUTE)

const workers = {
  main: '/workers/main.js'
}

const offWorkerStdout = bridge.onWorkerStdout(workers.main, (data) => {
  console.log('worker stdout', '[', workers.main, ']:', decoder.decode(data))
})

const offWorkerStderr = bridge.onWorkerStderr(workers.main, (data) => {
  console.error('worker stderr', '[', workers.main, ']:', decoder.decode(data))
})

const offWorkerIpc = bridge.onWorkerIPC(workers.main, (data) => {
  const message = decoder.decode(data)
  console.log('worker ipc', '[', workers.main, ']:', message)

  if (message.startsWith('metrics:state ')) {
    metrics = JSON.parse(message.slice('metrics:state '.length))
    showMetrics()
    return
  }

  onWorkerUpdaterEvent(message)
})

const offWorkerExit = bridge.onWorkerExit(workers.main, (code) => {
  console.log('Worker exited with code', code)
  metrics = null // or the next minute shows the last state again
  status.textContent = 'The worker stopped (code ' + code + '). Start the app again.'
  status.classList.remove('connected')
  offWorkerStdout()
  offWorkerStderr()
  offWorkerIpc()
  offWorkerExit()
})

// A worker that already runs sent its state before this window opened
bridge.startWorker(workers.main).then(() => bridge.writeWorkerIPC(workers.main, 'metrics:get'))
