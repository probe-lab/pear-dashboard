// The window: a side bar with the pages and the connection, and the page
// that the URL names. See pages.js for how pages are added.
import { h } from './dom.js'
import { count, localStart } from './format.js'
import { ICONS, PAGES, SECTIONS } from './pages.js'
import * as router from './router.js'
import { connect } from './worker.js'

const bridge = window.bridge
const MINUTE = 60_000
const SVG = 'http://www.w3.org/2000/svg'

// What the worker last sent with `metrics:state`, see lib/metrics-state.js
let state = {
  setup: null, // not known before the first state
  mode: null,
  error: null,
  connected: false,
  writable: false,
  revision: 0,
  summary: {
    rows: 0,
    pending: 0,
    newest: null,
    oldest: null,
    versions: [],
    platforms: [],
    processes: [],
    dht: [],
    swarms: []
  }
}
let stopped = null // the exit code of the worker

const main = document.getElementById('page')
const banner = document.getElementById('banner')
const status = document.getElementById('status')
const statusDetail = document.getElementById('status-detail')
const version = document.getElementById('v')

version.textContent = 'v' + bridge.pkg().version

// The side bar
const links = new Map()
document.getElementById('nav').replaceChildren(
  ...SECTIONS.map(({ title, pages }) =>
    h(
      'div',
      { class: 'nav-section' },
      h('div', { class: 'label nav-title' }, title),
      pages.map((page) => {
        const link = h(
          'a',
          { class: 'nav-link', href: router.href(page.id) },
          icon(page.icon),
          page.title
        )
        // Keep the settings of the URL, such as the time range
        link.addEventListener('click', (event) => {
          event.preventDefault()
          router.go(page.id, { path: undefined, row: undefined, install: undefined })
        })
        links.set(page.id, link)
        return link
      })
    )
  )
)

// The page that shows
let shown = null // { id, view }

function route({ page: id, params }) {
  if (!PAGES.has(id)) return router.go('overview')

  for (const [linkId, link] of links) link.classList.toggle('active', linkId === id)

  if (shown !== null && shown.id === id && shown.view.update) {
    shown.params = params
    return shown.view.update(params)
  }
  render(id, params)
}

function render(id, params) {
  if (shown !== null) shown.view.destroy()
  const el = h('div', { class: 'page' })
  main.replaceChildren(el)

  const page = {
    params,
    state: () => state,
    query: (request) => worker.query(request),
    set: router.set,
    go: router.go,
    setup: bridge.setup,
    error: (message) => showBanner('error', message)
  }
  shown = { id, params, view: PAGES.get(id).render(el, page) }
  document.title = PAGES.get(id).title + ' · Pear Dashboard'
}

function icon(name) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'icon')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', ICONS[name] || ICONS.chart)
  svg.append(path)
  return svg
}

// The connection, in the side bar, and the problems above the page
function showState() {
  const { setup, mode, error, connected, writable, summary } = state

  if (stopped !== null) {
    setStatus('stopped', 'Worker stopped', 'Code ' + stopped)
    return showBanner('error', 'The worker stopped (code ' + stopped + '). Start the app again.')
  }
  if (setup === null) {
    setStatus('', 'Starting', '')
    return showBanner(null)
  }
  if (setup === 'none') {
    setStatus('', 'No setup', '')
    return showBanner('info', 'The dashboard has no setup yet. Give it one on the Setup page.')
  }
  if (setup === 'invalid') {
    setStatus('stopped', 'Setup not valid', '')
    return showBanner('error', 'The setup is not valid (' + error + '). See the Setup page.')
  }

  const detail = []
  if (mode === 'read') detail.push('Read only')
  else detail.push(writable ? 'Collecting' : 'Collecting, not a writer yet')
  if (summary.newest !== null) detail.push('Newest total ' + localStart(summary.newest))
  else if (connected) detail.push('No totals yet')
  if (summary.rows > 0) detail.push(count(summary.rows) + ' totals')
  if (summary.pending > 0) detail.push(count(summary.pending) + ' only on this machine')
  setStatus(
    connected ? 'connected' : '',
    connected ? 'Connected' : 'Not connected',
    detail.join(' · ')
  )
  showBanner(error === null ? null : 'error', error === null ? '' : 'Error: ' + error)
}

function setStatus(kind, text, detail) {
  status.className = 'status ' + kind
  status.textContent = text
  statusDetail.textContent = detail
}

function showBanner(kind, text = '') {
  banner.hidden = kind === null
  banner.className = 'banner ' + (kind || '')
  banner.textContent = text
}

// The lists of the summary fill the selectors of a page, so a page with
// new ones renders again
function lists(summary) {
  const { versions, platforms, processes, dht, swarms } = summary
  return JSON.stringify([versions, platforms, processes, dht, swarms])
}

const worker = connect(bridge, '/workers/main.js', {
  onstate(next) {
    const before = state
    state = next
    showState()

    // Without a valid setup there is nothing to show but the setup page
    const missing = next.setup === 'none' || next.setup === 'invalid'
    if (missing && next.setup !== before.setup) router.go('setup')

    if (shown === null || next.revision === before.revision) return

    // A page can show something else in each mode
    if (next.mode !== before.mode) return render(shown.id, shown.params)

    // A page without update() builds its selectors once
    const relist = lists(next.summary) !== lists(before.summary) && !shown.view.update
    if (relist) render(shown.id, shown.params)
    else shown.view.refresh()
  },
  onother: onUpdaterEvent,
  onexit(code) {
    console.log('Worker exited with code', code)
    stopped = code
    showState()
  }
})

// The time range of a dashboard ends now, also when no new total comes
setInterval(() => {
  if (shown !== null && stopped === null && shown.view.tick) shown.view.tick()
}, MINUTE)

router.onchange(route)
route(router.current())
showState()

// Updates of the app, as in the template
function onUpdaterEvent(name) {
  if (name === 'updating') {
    version.textContent = 'Updating…'
    return
  }
  if (name === 'updated') showUpdateReady()
}

function showUpdateReady() {
  version.textContent = 'Update ready'
  const btn = document.getElementById('update-btn')
  btn.hidden = false
  btn.onclick = async () => {
    btn.disabled = true
    btn.textContent = 'Updating…'
    try {
      await bridge.applyUpdate()
      await bridge.appAfterUpdate()
    } catch (err) {
      version.textContent = 'Update failed: ' + err.message
      btn.hidden = true
    }
  }
}
