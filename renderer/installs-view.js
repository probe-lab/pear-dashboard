// The installs page: the installs that this collector accepted, and one
// install over time, from the samples in its log (see lib/installs.js). Only
// a dashboard that collects has them. The install and the time range are in
// the URL.
import { json } from './browser-view.js'
import { createChart } from './chart.js'
import { h } from './dom.js'
import { UNITS, count, localTime } from './format.js'
import { infoButton } from './info.js'

const HOUR = 60 * 60_000
const RANGES = { '1h': HOUR, '6h': 6 * HOUR, '24h': 24 * HOUR, '7d': 7 * 24 * HOUR }
const DEFAULT_RANGE = '6h'

// The charts of one install: per series its name in the history and its
// label. `info` is the text of the info button, one string per paragraph.
const PANELS = [
  {
    title: 'Event loop lag',
    subtitle: 'Median p50 and largest p99 of the samples',
    info: [
      'The event loop lag of this install. The lag is the time that a task waits after it is due, because the app is busy with other work. While the loop waits, the app does not answer peers.',
      'Each sample has the p50 and the p99 of the lag since the sample before it. p50 is the median of the p50 values of the samples in the step. p99 is the largest p99 of the samples in the step.'
    ],
    unit: 'ms',
    series: [
      ['p50', 'p50'],
      ['p99', 'p99']
    ]
  },
  {
    title: 'DHT requests',
    subtitle: 'Responses and timeouts, all DHT nodes',
    info: [
      'The requests that the DHT nodes of this install sent to other DHT nodes, added up over all its DHT nodes.',
      'Responses are requests that got an answer. Timeouts are requests that got no answer in time.',
      'A step that has no value had no samples, or a counter of the install went down, such as after a restart.'
    ],
    unit: 'count',
    series: [
      ['responses', 'Responses'],
      ['timeouts', 'Timeouts']
    ]
  },
  {
    title: 'Connections',
    subtitle: 'Attempted as client and opened, all swarms',
    info: [
      'The connections of this install to other peers, added up over all its swarms.',
      'Attempted counts the connections that the install tried to open as the client. Opened counts the connections that opened: those that the install opened as the client, and those that other peers opened to it.',
      'Opened can be more than attempted, because it also counts the connections from other peers.'
    ],
    unit: 'count',
    series: [
      ['attempted', 'Attempted'],
      ['opened', 'Opened']
    ]
  }
]

/**
 * @param {HTMLElement} el
 * @param {object} page - See app.js.
 * @returns {{ refresh: () => void, tick: () => void, update: (params: object) => void, destroy: () => void }}
 */
export function renderInstalls(el, page) {
  let params = page.params
  let installs = [] // the pages loaded so far
  let next = null
  let listed = 0 // answers of an earlier load are dropped
  let loaded = 0
  let shown = null // the charts of the install that shows: { id, range, parts }

  const head = h(
    'header',
    { class: 'page-head' },
    h('h1', {}, 'Installs'),
    h(
      'p',
      { class: 'description' },
      'The installs that this collector accepted, and one install over time, from the samples in its log. This data stays on this machine.'
    )
  )

  if (page.state().mode !== 'collect') {
    el.replaceChildren(
      head,
      h(
        'section',
        { class: 'card notice' },
        h('h2', {}, 'Only in collect mode'),
        h(
          'p',
          {},
          'A read-only dashboard has the totals of all installs, and they hold no data of a single install. To see installs, pick "Collect on this machine" on the Setup page.'
        )
      )
    )
    return { refresh() {}, destroy() {} }
  }

  const filterInput = h('input', {
    class: 'filter-input',
    type: 'search',
    placeholder: 'Filter by key',
    oninput: () => showList()
  })
  const listInfo = h('p', { class: 'label list-info' })
  const list = h('ul', { class: 'entries', role: 'listbox' })
  const more = h('button', { class: 'ghost more', onclick: () => load(true) }, 'Load more')
  const refreshButton = h('button', { class: 'ghost', onclick: () => refresh() }, 'Refresh')
  const detail = h('section', { class: 'card install-detail' })

  el.replaceChildren(
    head,
    h(
      'div',
      { class: 'installs' },
      h(
        'section',
        { class: 'card browser-list' },
        h('div', { class: 'list-head' }, filterInput, listInfo, refreshButton),
        list,
        more
      ),
      detail
    )
  )

  load(false)
  showInstall()

  async function refresh() {
    refreshButton.disabled = true
    await Promise.all([load(false), showInstall()])
    refreshButton.disabled = false
  }

  function range() {
    return Object.hasOwn(RANGES, params.history) ? params.history : DEFAULT_RANGE
  }

  // The first page of installs, or the next one
  async function load(append) {
    const mine = ++listed
    more.disabled = true

    let result = null
    try {
      result = await page.query({ type: 'installs', after: append ? next : null })
    } catch (err) {
      if (mine !== listed) return
      list.replaceChildren(h('li', { class: 'message' }, err.message))
      listInfo.textContent = ''
      more.style.display = 'none'
      return
    }
    if (mine !== listed) return

    installs = append ? installs.concat(result.installs) : result.installs
    next = result.next
    showList()
  }

  function showList() {
    const filter = filterInput.value.trim()
    const matches = filter === '' ? installs : installs.filter(({ id }) => id.includes(filter))
    // The install with the newest sample first
    const sorted = [...matches].sort((a, b) => seen(b) - seen(a))

    list.replaceChildren(
      ...sorted.map(({ id, latest }) => {
        const selected = id === params.install
        return h(
          'li',
          {},
          h(
            'button',
            {
              class: 'entry' + (selected ? ' selected' : ''),
              role: 'option',
              'aria-selected': String(selected),
              title: id,
              onclick: () => page.set({ install: id })
            },
            h('span', { class: 'entry-name' }, id),
            h(
              'span',
              { class: 'entry-hint' },
              latest === null || latest.time === null ? 'no sample' : localTime(latest.time)
            )
          )
        )
      })
    )
    if (installs.length === 0) {
      list.append(
        h('li', { class: 'message' }, 'No install yet. One shows here when its log is accepted.')
      )
    }

    const total = count(installs.length) + (next === null ? '' : '+')
    const noun = installs.length === 1 && next === null ? ' install' : ' installs'
    listInfo.textContent = (filter === '' ? total : sorted.length + ' of ' + total) + noun
    more.style.display = next === null ? 'none' : 'block'
    more.disabled = false
  }

  function seen({ latest }) {
    return latest === null || latest.time === null ? 0 : latest.time
  }

  // The install of the URL. The charts stay while only their values change.
  async function showInstall() {
    const id = params.install || ''
    if (id === '') {
      dispose()
      detail.replaceChildren(h('div', { class: 'empty static' }, 'Pick an install to see it'))
      return
    }

    const mine = ++loaded
    let history = null
    try {
      history = await page.query({ type: 'install', install: id, range: RANGES[range()] })
    } catch (err) {
      if (mine !== loaded) return
      dispose()
      detail.replaceChildren(h('div', { class: 'empty static' }, err.message))
      return
    }
    if (mine !== loaded) return

    if (history === null) {
      dispose()
      detail.replaceChildren(
        h('div', { class: 'empty static' }, 'This collector has no install with the key ' + id)
      )
      return
    }

    if (shown === null || shown.id !== id || shown.range !== range()) build(id)
    fill(history)
  }

  function build(id) {
    dispose()

    const copy = h(
      'button',
      {
        class: 'ghost',
        onclick: async () => {
          await navigator.clipboard.writeText(id)
          copy.textContent = 'Copied'
          setTimeout(() => (copy.textContent = 'Copy'), 1500)
        }
      },
      'Copy'
    )
    const ranges = h(
      'div',
      { class: 'segmented', role: 'group', 'aria-label': 'Time range' },
      Object.keys(RANGES).map((name) =>
        h(
          'button',
          {
            class: name === range() ? 'active' : null,
            'aria-pressed': String(name === range()),
            onclick: () => page.set({ history: name })
          },
          name
        )
      )
    )

    const facts = h('dl', { class: 'facts' })
    const panels = PANELS.map((panel) => {
      const plot = h('div', { class: 'chart' })
      const empty = h('div', { class: 'empty' }, 'No samples in this time range')
      const card = h(
        'div',
        { class: 'install-panel' },
        h(
          'div',
          { class: 'panel-title' },
          h('h3', {}, panel.title),
          infoButton(panel.title, panel.info)
        ),
        h('p', { class: 'label' }, panel.subtitle),
        h('div', { class: 'plot' }, plot, empty)
      )
      return { panel, card, plot, empty, chart: null }
    })
    const newest = h('div', { class: 'install-newest' })

    detail.replaceChildren(
      h('div', { class: 'detail-head' }, h('code', { class: 'detail-key' }, id), copy),
      facts,
      ranges,
      h(
        'div',
        { class: 'install-panels' },
        panels.map(({ card }) => card)
      ),
      h('h3', {}, 'Newest sample'),
      newest
    )

    // After the plots are in the page: a chart takes the size of its element
    for (const part of panels) part.chart = createChart(part.plot)
    shown = { id, range: range(), facts, panels, newest }
  }

  function fill(history) {
    const value = history.latest === null ? null : history.latest.value
    const text = (field) =>
      value !== null && typeof value[field] === 'string' ? value[field] : '–'
    const time = value !== null && Number.isFinite(value.time) ? localTime(value.time) : '–'

    const items = [
      ['Accepted', history.accepted === null ? '–' : localTime(history.accepted)],
      ['Newest sample', time],
      ['Version', text('version')],
      ['Platform', text('platform')],
      ['Process', text('process')],
      ['Samples in range', count(history.samples)]
    ]
    shown.facts.replaceChildren(
      ...items.flatMap(([name, item]) => [h('dt', { class: 'label' }, name), h('dd', {}, item)])
    )

    for (const { panel, chart, empty } of shown.panels) {
      const drawn = chart.render({
        from: history.from,
        to: history.to,
        step: history.step,
        series: panel.series.map(([name, label], i) => ({
          name: label,
          color: cssColor('--series-' + (i + 1)),
          data: history.series[name]
        })),
        unit: UNITS[panel.unit]
      })
      empty.style.display = drawn === 0 ? 'flex' : 'none'
    }

    shown.newest.replaceChildren(
      value === null ? h('p', { class: 'check' }, 'No sample yet') : json(value)
    )
  }

  function dispose() {
    if (shown === null) return
    for (const { chart } of shown.panels) chart.dispose()
    shown = null
  }

  return {
    // The totals changed: a sample came, so an install can be new
    refresh,
    // The time range ends now, and a sample can be new: a new sample changes
    // no total before its 5 minutes are over
    tick() {
      load(false)
      showInstall()
    },
    update(changes) {
      params = changes
      showList()
      showInstall()
    },
    destroy() {
      listed++
      loaded++
      dispose()
    }
  }
}

function cssColor(name) {
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
