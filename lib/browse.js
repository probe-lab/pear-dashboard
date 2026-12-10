// The database browser of the window: look around in a database like in a
// directory. It only reads. Several databases are shown as one: in collect
// mode, the totals and the rows of the collector about each install.
const b4a = require('b4a')

const LIMIT = 200 // names per page

/**
 * The names under a path, one page at a time. A name that ends with a slash
 * has rows under it. Each name costs one read, also when thousands of rows
 * are under it.
 *
 * @param {Hyperbee[]} bees
 * @param {string} path - Such as '' or 'agg/1.0.0/'.
 * @param {object} [opts]
 * @param {string | null} [opts.after] - The last name of the page before.
 * @param {number} [opts.limit]
 * @returns {Promise<{ path: string, names: string[], next: string | null }>}
 *   `next` is the name to give as `after` for the next page, or null if this
 *   is the last page.
 */
exports.list = async function list(bees, path, { after = null, limit = LIMIT } = {}) {
  const dir = toDir(path)
  const end = b4a.concat([b4a.from(dir), b4a.from([0xff])])
  let from = after === null ? { gte: b4a.from(dir) } : past(dir + after)
  const names = []

  while (names.length < limit) {
    const entry = await first(bees, { ...from, lt: end })
    if (entry === null) return { path: dir, names, next: null }

    const key = b4a.toString(entry.key)
    const rest = key.slice(dir.length)
    const slash = rest.indexOf('/')
    const name = slash === -1 ? rest : rest.slice(0, slash + 1)

    names.push(name)
    from = past(dir + name)
  }

  const more = await first(bees, { ...from, lt: end })
  return { path: dir, names, next: more === null ? null : names[names.length - 1] }
}

/**
 * One row.
 *
 * @param {Hyperbee[]} bees
 * @param {string} path
 * @returns {Promise<{ path: string, json: any, text: string | null } | null>}
 *   `json` is the parsed row, or undefined if it is not JSON. Then `text`
 *   has it as text. Null if there is no row.
 */
exports.get = async function get(bees, path) {
  let node = null
  for (const bee of bees) {
    node = await bee.get(b4a.from(path))
    if (node !== null) break
  }
  if (node === null) return null

  const text = b4a.toString(node.value)
  try {
    return { path, json: JSON.parse(text), text: null }
  } catch {
    return { path, json: undefined, text }
  }
}

// The row with the smallest key in a range, in any of the databases
async function first(bees, range) {
  let min = null
  for (const bee of bees) {
    const entry = await bee.peek(range)
    if (entry !== null && (min === null || b4a.compare(entry.key, min.key) < 0)) min = entry
  }
  return min
}

function toDir(path) {
  return path === '' || path.endsWith('/') ? path : path + '/'
}

// The range after a name: a row, or a directory with all rows under it. '0'
// is the character after '/'.
function past(name) {
  if (name.endsWith('/')) return { gte: b4a.from(name.slice(0, -1) + '0') }
  return { gt: b4a.from(name) }
}
