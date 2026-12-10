// The setup page: the mode of the dashboard and the values that the mode
// needs. The main process checks, saves and applies a setup (see
// electron/main.js). A collector.json is picked and read there, so its
// content never gets to the window.
import { h } from './dom.js'

const CHECK_WAIT = 300 // ms after the last key, before a read token is checked

const MODES = [
  {
    id: 'read',
    title: 'Read only',
    text: 'Shows the totals that the collectors of the app publish. It needs the read token of the app.'
  },
  {
    id: 'collect',
    title: 'Collect on this machine',
    text: 'Makes this machine one more collector of the app, while the dashboard is open. It needs the collector.json of the app.'
  }
]

// What the collect mode does, so the choice is an informed one
const COLLECT_NOTES = [
  'It announces itself on the DHT, and the installs of the app connect to it.',
  'It stores the logs of the installs on this machine, and counts their totals.',
  'It becomes a writer of the shared totals database. A collector that can write must be online at its first start.',
  'The dashboard keeps a copy of collector.json, with the collector secret key, in its storage directory.',
  'Do not use it for an app with many installs: each install connects to up to three collectors.'
]

const SOURCES = {
  flag: 'from a flag of this start',
  saved: 'from this page',
  package: 'from package.json'
}

/**
 * @param {HTMLElement} el
 * @param {object} page - See app.js.
 * @returns {{ refresh: () => void, destroy: () => void }}
 */
export function renderSetup(el, page) {
  let mode = 'read'
  const results = { read: null, collect: null } // of the last check, per mode
  let fileName = null
  let info = { source: null, mode: null } // of the setup that runs
  let generation = 0 // of the checks: only the newest one counts
  let timer = null
  let busy = false

  const now = h('p', { class: 'setup-now' })
  const options = h('div', { class: 'options', role: 'radiogroup', 'aria-label': 'Mode' })
  const values = h('div', { class: 'setup-values' })
  const result = h('p', { class: 'check', role: 'status' })
  const start = h('button', { class: 'pill', onclick: apply }, 'Start')

  const tokenInput = h('textarea', {
    class: 'token-input',
    rows: '3',
    spellcheck: 'false',
    placeholder: 'Paste the read token',
    'aria-label': 'Read token',
    oninput: () => {
      results.read = null
      generation++
      clearTimeout(timer)
      timer = setTimeout(checkToken, CHECK_WAIT)
      showCheck()
    }
  })
  const pickButton = h('button', { class: 'ghost', onclick: pick }, 'Pick collector.json…')
  const picked = h('span', { class: 'picked' })

  el.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h('h1', {}, 'Setup'),
      h(
        'p',
        { class: 'description' },
        'What the dashboard opens, and how. The setup is saved on this machine and used at each start.'
      )
    ),
    h(
      'div',
      { class: 'setup' },
      h('section', { class: 'card setup-step' }, h('h2', {}, 'Now'), now),
      h('section', { class: 'card setup-step' }, step(1, 'Mode'), options),
      h('section', { class: 'card setup-step' }, step(2, 'Values'), values),
      h('section', { class: 'card setup-step' }, step(3, 'Check'), result),
      h('section', { class: 'card setup-step' }, step(4, 'Start'), start)
    )
  )

  page.setup.get().then((got) => {
    info = got
    // The mode that runs is the one to change
    if (got.mode === 'read' || got.mode === 'collect') mode = got.mode
    show()
  })
  show()

  function step(number, title) {
    return h('h2', {}, h('span', { class: 'step-number' }, number), title)
  }

  function show() {
    showNow()
    showOptions()
    showValues()
    showCheck()
  }

  // The setup that runs, from the state of the worker and from where the
  // main process took it
  function showNow() {
    const state = page.state()
    const title = MODES.find(({ id }) => id === state.mode)?.title

    if (state.setup === 'ok') {
      now.textContent = title + ', ' + (SOURCES[info.source] || 'set')
    } else if (state.setup === 'invalid') {
      now.textContent = 'The setup is not valid: ' + state.error
    } else {
      now.textContent = 'No setup yet. Pick a mode and give its values.'
    }
    if (locked()) {
      now.textContent += '. Start the app without the flag to change the setup on this page.'
    }
  }

  // A flag wins over the setup of this page, so the page cannot change it
  function locked() {
    return info.source === 'flag'
  }

  function showOptions() {
    options.replaceChildren(
      ...MODES.map(({ id, title, text }) =>
        h(
          'button',
          {
            class: 'option' + (id === mode ? ' selected' : ''),
            role: 'radio',
            'aria-checked': String(id === mode),
            disabled: locked(),
            onclick: () => {
              if (id === mode) return
              mode = id
              show()
            }
          },
          h('span', { class: 'option-title' }, title),
          h('span', { class: 'option-text' }, text)
        )
      )
    )
  }

  function showValues() {
    tokenInput.disabled = locked()
    pickButton.disabled = locked()

    if (mode === 'read') return values.replaceChildren(tokenInput)

    picked.textContent = fileName === null ? 'No file picked' : fileName
    values.replaceChildren(
      h('div', { class: 'pick-line' }, pickButton, picked),
      h(
        'ul',
        { class: 'notes' },
        COLLECT_NOTES.map((note) => h('li', {}, note))
      )
    )
  }

  function showCheck() {
    const checked = results[mode]
    let kind = ''
    let text = mode === 'read' ? 'Paste a read token.' : 'Pick a collector.json.'

    if (checked !== null && checked.ok) {
      kind = 'ok'
      text =
        (mode === 'read' ? 'The read token is valid. ' : 'The file is valid. ') + peers(checked)
    } else if (checked !== null) {
      kind = 'error'
      text = 'Not valid: ' + checked.error
    } else if (mode === 'read' && tokenInput.value.trim() !== '') {
      text = 'Checking…'
    }

    result.className = 'check ' + kind
    result.textContent = text
    start.disabled = busy || locked() || checked === null || !checked.ok
  }

  // Where the totals are while no collector is online
  function peers(checked) {
    const count = checked.blindPeers
    if (count === 0) return 'It has no blind peer: totals come only while a collector is online.'
    return count === 1 ? '1 blind peer holds the totals.' : count + ' blind peers hold the totals.'
  }

  async function checkToken() {
    const token = tokenInput.value.trim()
    if (token === '') return
    const mine = ++generation

    const answer = await page.setup.check(token)
    if (mine !== generation) return
    results.read = answer
    showCheck()
  }

  async function pick() {
    const answer = await page.setup.pick()
    if (answer === null) return // no file was picked
    fileName = answer.name
    results.collect = answer
    showValues()
    showCheck()
  }

  async function apply() {
    busy = true
    showCheck()

    const answer = await page.setup.apply({ mode, readToken: tokenInput.value })
    busy = false
    if (!answer.ok) {
      results[mode] = answer
      return showCheck()
    }
    page.go('overview')
  }

  return {
    // A new setup runs, or the one that runs changed its state
    refresh() {
      page.setup.get().then((got) => {
        info = got
        showNow()
        showOptions()
        showCheck()
      })
    },
    destroy() {
      generation++ // a check that runs has no page to show on
      clearTimeout(timer)
    }
  }
}
