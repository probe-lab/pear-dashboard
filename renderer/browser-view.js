// The database browser: the rows of the totals database as directories, one
// row in full, and a console with the commands of the collector's terminal
// (ls, cat, help). In collect mode, also the rows that stay on this machine.
// It only reads. The path and the row are in the URL. The back button of a
// mouse goes one level up.
import { h } from './dom.js'
import { localStart } from './format.js'

const START = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ // the start of the period of a total, in UTC

// The console keeps its lines while the window is open, also on other pages
const history = [] // commands, newest last
const lines = [] // { command, output, error }

/**
 * @param {HTMLElement} el
 * @param {object} page - See app.js.
 * @returns {{ refresh: () => void, update: (params: object) => void, destroy: () => void }}
 */
export function renderBrowser(el, page) {
  let params = page.params
  let names = [] // of the directory, the pages loaded so far
  let next = null
  let generation = 0

  const crumbs = h('nav', { class: 'crumbs', 'aria-label': 'Path' })
  const pathInput = h('input', {
    class: 'path-input',
    type: 'text',
    spellcheck: 'false',
    placeholder: 'Go to a path, such as agg/',
    onkeydown: (event) => {
      if (event.key !== 'Enter') return
      const path = pathInput.value.trim()
      if (path === '' || path.endsWith('/')) page.set({ path, row: '' })
      else page.set({ path: parent(path), row: path.slice(parent(path).length) })
    }
  })
  const filterInput = h('input', {
    class: 'filter-input',
    type: 'search',
    placeholder: 'Filter',
    oninput: () => showList()
  })
  const list = h('ul', { class: 'entries', role: 'listbox' })
  const more = h('button', { class: 'ghost more', onclick: () => load(true) }, 'Load more')
  const listInfo = h('p', { class: 'label list-info' })
  const refreshButton = h('button', { class: 'ghost', onclick: () => refresh() }, 'Refresh')
  const detail = h('div', { class: 'detail' })

  const output = h('div', { class: 'console-output', role: 'log' })
  let back = 0 // steps back in the history with the up key
  const prompt = h('input', {
    class: 'console-input',
    type: 'text',
    spellcheck: 'false',
    placeholder: 'ls agg/   (help lists the commands)',
    onkeydown: (event) => {
      if (event.key === 'Enter') return run(prompt.value)
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        back = Math.max(0, Math.min(history.length, back + (event.key === 'ArrowUp' ? 1 : -1)))
        prompt.value = back === 0 ? '' : history[history.length - back]
      }
    }
  })

  el.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h('h1', {}, 'Database'),
      h(
        'p',
        { class: 'description' },
        'The rows of the totals database: totals under agg/, and one row under writer/ for each collector that writes. ' +
          (page.state().mode === 'collect'
            ? 'Also the rows that stay on this machine: inst/, samples/, dirty/ and counted. '
            : '') +
          'Read-only.'
      )
    ),
    h('div', { class: 'toolbar' }, crumbs, pathInput),
    h(
      'div',
      { class: 'browser' },
      h(
        'section',
        { class: 'card browser-list' },
        h('div', { class: 'list-head' }, filterInput, listInfo, refreshButton),
        list,
        more
      ),
      h('section', { class: 'card browser-detail' }, detail)
    ),
    h(
      'section',
      { class: 'card console' },
      h(
        'div',
        { class: 'console-head' },
        h('h2', {}, 'Console'),
        h('span', { class: 'label' }, 'Commands of the collector terminal')
      ),
      output,
      h('div', { class: 'console-line' }, h('span', { class: 'console-mark' }, '>'), prompt)
    )
  )

  window.addEventListener('mouseup', onMouseUp)
  showConsole()
  show()

  function show() {
    pathInput.value = dir() + (params.row || '')
    showCrumbs()
    load(false)
    showRow()
  }

  function dir() {
    const path = params.path || ''
    return path === '' || path.endsWith('/') ? path : path + '/'
  }

  function showCrumbs() {
    const parts = dir().split('/').filter(Boolean)
    const items = [
      h('a', { href: '#', onclick: go(''), class: parts.length === 0 ? 'here' : null }, 'root')
    ]
    let path = ''
    for (const [i, part] of parts.entries()) {
      path += part + '/'
      items.push(h('span', { class: 'sep' }, '/'))
      items.push(
        h(
          'a',
          { href: '#', onclick: go(path), class: i === parts.length - 1 ? 'here' : null },
          part
        )
      )
    }
    crumbs.replaceChildren(...items)
  }

  // The back button of a mouse: from a row to its directory, from a directory
  // to its parent. preventDefault() stops Chromium from also going back in the
  // history of the URL.
  function onMouseUp(event) {
    if (event.button !== 3) return
    event.preventDefault()
    if (params.row) page.set({ row: '' })
    else if (dir() !== '') page.set({ path: parent(dir().slice(0, -1)), row: '' })
  }

  async function refresh() {
    refreshButton.disabled = true
    await Promise.all([load(false), showRow()])
    refreshButton.disabled = false
  }

  function go(path) {
    return (event) => {
      event.preventDefault()
      page.set({ path, row: '' })
    }
  }

  // The first page of names, or the next one
  async function load(append) {
    const mine = append ? generation : ++generation
    more.disabled = true

    let result = null
    try {
      result = await page.query({ type: 'list', path: dir(), after: append ? next : null })
    } catch (err) {
      if (mine !== generation) return
      list.replaceChildren(h('li', { class: 'message' }, err.message))
      listInfo.textContent = ''
      more.style.display = 'none'
      return
    }
    if (mine !== generation) return

    names = append ? names.concat(result.names) : result.names
    next = result.next
    showList()
  }

  function showList() {
    const filter = filterInput.value.trim()
    const shown = filter === '' ? names : names.filter((name) => name.includes(filter))

    list.replaceChildren(
      ...shown.map((name) => {
        const isDir = name.endsWith('/')
        const selected = !isDir && name === params.row
        return h(
          'li',
          {},
          h(
            'button',
            {
              class: 'entry' + (isDir ? ' dir' : '') + (selected ? ' selected' : ''),
              role: 'option',
              'aria-selected': String(selected),
              onclick: () =>
                isDir ? page.set({ path: dir() + name, row: '' }) : page.set({ row: name })
            },
            h('span', { class: 'entry-icon', 'aria-hidden': 'true' }, isDir ? '▸' : '·'),
            h('span', { class: 'entry-name' }, name),
            START.test(name) ? h('span', { class: 'entry-hint' }, localStart(name)) : null
          )
        )
      })
    )
    if (names.length === 0) list.append(h('li', { class: 'message' }, 'Nothing under this path'))

    const count = names.length + (next === null ? '' : '+')
    const noun = names.length === 1 && next === null ? ' name' : ' names'
    listInfo.textContent = (filter === '' ? count : shown.length + ' of ' + count) + noun
    more.style.display = next === null ? 'none' : 'block'
    more.disabled = false
  }

  async function showRow() {
    const name = params.row || ''
    if (name === '') {
      detail.replaceChildren(h('div', { class: 'empty static' }, 'Pick a row to see it'))
      return
    }

    const path = dir() + name
    let row = null
    try {
      row = await page.query({ type: 'get', path })
    } catch (err) {
      detail.replaceChildren(h('div', { class: 'empty static' }, err.message))
      return
    }
    if (dir() + (params.row || '') !== path) return // another row was picked meanwhile

    if (row === null) {
      detail.replaceChildren(h('div', { class: 'empty static' }, 'Not found: ' + path))
      return
    }

    const total = path.startsWith('agg/') && isTotal(row.json)
    const copy = h(
      'button',
      {
        class: 'ghost',
        onclick: async () => {
          await navigator.clipboard.writeText(row.text ?? JSON.stringify(row.json, null, 2))
          copy.textContent = 'Copied'
          setTimeout(() => (copy.textContent = 'Copy'), 1500)
        }
      },
      'Copy'
    )

    const parts = [
      h('div', { class: 'detail-head' }, h('code', { class: 'detail-key' }, path), copy)
    ]
    if (total) parts.push(facts(path, row.json))
    parts.push(
      row.text !== null
        ? h('pre', { class: 'json' }, row.text)
        : json(total ? row.json.value : row.json)
    )
    detail.replaceChildren(...parts)
  }

  async function run(line) {
    line = line.trim()
    if (line === '') return
    prompt.value = ''
    back = 0
    if (history[history.length - 1] !== line) history.push(line)

    if (line === 'clear') {
      lines.length = 0
      return showConsole()
    }

    try {
      lines.push({ command: line, output: await page.query({ type: 'run', line }), error: false })
    } catch (err) {
      lines.push({ command: line, output: err.message, error: true })
    }
    showConsole()
  }

  function showConsole() {
    output.replaceChildren(
      ...lines.map(({ command, output, error }) =>
        h(
          'div',
          { class: 'console-entry' },
          h('div', { class: 'console-command' }, '> ' + command),
          h('pre', { class: error ? 'console-error' : null }, output)
        )
      )
    )
    output.scrollTop = output.scrollHeight
  }

  return {
    // The totals changed: the names and the row can be new
    refresh,
    update(changes) {
      const moved = (changes.path || '') !== (params.path || '')
      params = changes
      if (moved) {
        filterInput.value = ''
        return show()
      }
      pathInput.value = dir() + (params.row || '')
      showList()
      showRow()
    },
    destroy() {
      generation++
      window.removeEventListener('mouseup', onMouseUp)
    }
  }
}

function parent(path) {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? '' : path.slice(0, slash + 1)
}

function isTotal(json) {
  return typeof json === 'object' && json !== null && Number.isFinite(json.count) && 'value' in json
}

// What the key and the count of a total say
function facts(path, { count }) {
  const [, version, platform, process, length, start] = path.split('/')
  const items = [
    ['Version', version],
    ['Platform', platform],
    ['Process', process],
    ['Period', start ? `${length} from ${localStart(start)} (${start} UTC)` : ''],
    ['Samples counted', String(count)]
  ]
  return h(
    'dl',
    { class: 'facts' },
    items.flatMap(([name, value]) => [h('dt', { class: 'label' }, name), h('dd', {}, value)])
  )
}

/** A value as indented JSON, with keys, strings and numbers in their own color. */
export function json(value) {
  const pre = h('pre', { class: 'json' })
  write(pre, value, 0)
  return pre
}

function write(pre, value, depth) {
  const pad = '  '.repeat(depth)

  if (Array.isArray(value) || (typeof value === 'object' && value !== null)) {
    const isArray = Array.isArray(value)
    const entries = isArray ? value.map((item, i) => [i, item]) : Object.entries(value)
    if (entries.length === 0) return pre.append(isArray ? '[]' : '{}')

    pre.append(isArray ? '[\n' : '{\n')
    for (const [i, [key, item]] of entries.entries()) {
      pre.append(pad + '  ')
      if (!isArray) pre.append(h('span', { class: 'json-key' }, JSON.stringify(key)), ': ')
      write(pre, item, depth + 1)
      pre.append(i < entries.length - 1 ? ',\n' : '\n')
    }
    return pre.append(pad + (isArray ? ']' : '}'))
  }

  const kind =
    typeof value === 'string' ? 'string' : typeof value === 'number' ? 'number' : 'literal'
  pre.append(h('span', { class: 'json-' + kind }, JSON.stringify(value)))
}
