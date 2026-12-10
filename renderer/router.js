// The page and its settings are in the hash of the URL, such as
// #/dht?range=24h&step=1h&version=1.0.0. A setting stays when the page
// changes, so all dashboards show the same time range and filters.
const HOME = 'overview'

/** @returns {{ page: string, params: object }} */
export function current() {
  const hash = window.location.hash.replace(/^#\/?/, '')
  const mark = hash.indexOf('?')
  const page = (mark === -1 ? hash : hash.slice(0, mark)) || HOME
  const params = Object.fromEntries(new URLSearchParams(mark === -1 ? '' : hash.slice(mark + 1)))
  return { page: decodeURIComponent(page), params }
}

/** The hash of a page with these settings. Empty values are left out. */
export function href(page, params = {}) {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(name, value)
  }
  const text = query.toString()
  return '#/' + encodeURIComponent(page) + (text === '' ? '' : '?' + text)
}

/** Goes to a page. Settings that are not given stay as they are. */
export function go(page, changes = {}) {
  const { params } = current()
  window.location.hash = href(page, { ...params, ...changes })
}

/** Changes settings of the page that shows. */
export function set(changes) {
  go(current().page, changes)
}

export function onchange(fn) {
  window.addEventListener('hashchange', () => fn(current()))
}
