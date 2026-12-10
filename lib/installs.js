// What the installs page shows: the installs that the collector accepted,
// and the history of one install, read from its log. Only a dashboard that
// collects has them: the totals hold no data of a single install.
const b4a = require('b4a')
const totals = require('pear-metrics-collector/lib/totals')

const LIMIT = 200 // installs per page
const WAIT = 3000 // ms, for entries that a peer has and this machine does not
const ID = /^[a-z0-9]{52}$/ // a log key, as in the rows inst/<log key>/

const MINUTE = 60_000
const HOUR = 60 * MINUTE

// The time ranges of a history, each with the step of its points
const RANGES = new Map([
  [HOUR, MINUTE],
  [6 * HOUR, 5 * MINUTE],
  [24 * HOUR, 15 * MINUTE],
  [7 * 24 * HOUR, HOUR]
])

/**
 * The installs, one page at a time, in the order of their keys.
 *
 * @param {Hyperbee} bee - The rows of the collector about each install.
 * @param {object} [opts]
 * @param {string | null} [opts.after] - The last id of the page before.
 * @param {number} [opts.limit]
 * @returns {Promise<{ installs: object[], next: string | null }>} Per install
 *   `{ id, accepted, latest }`: when the collector accepted it, in ms, and
 *   the main fields of its newest sample, or null without one. `next` is the
 *   id to give as `after` for the next page, or null if this is the last one.
 */
exports.list = async function list(bee, { after = null, limit = LIMIT } = {}) {
  if (after !== null && !isId(after)) throw new Error('not a valid install: ' + after)

  // '0' is the character after '/': the first key after the rows of `after`
  const from = after === null ? 'inst/' : 'inst/' + after + '0'
  const installs = []
  let install = null

  for await (const { key, value } of bee.createReadStream({
    gte: b4a.from(from),
    lt: b4a.from('inst0')
  })) {
    const [, id, row] = b4a.toString(key).split('/')

    if (install === null || install.id !== id) {
      if (installs.length === limit) return { installs, next: install.id }
      install = { id, accepted: null, latest: null }
      installs.push(install)
    }

    const json = parse(value)
    if (row === 'info') install.accepted = number(json.accepted)
    if (row === 'latest') install.latest = brief(json.value)
  }

  return { installs, next: null }
}

/**
 * One install over a time range that ends now: its samples, added up per
 * step. A counter in a sample is a running total, so a point has what the
 * samples of its step add. The first sample of the range has no sample
 * before it to compare with, so it adds nothing.
 *
 * @param {Collector} collector - One that collects.
 * @param {string} id - The log key of the install.
 * @param {object} opts
 * @param {number} opts.range - In ms: 1 hour, 6 hours, 24 hours or 7 days.
 * @param {number} [now]
 * @returns {Promise<object | null>} `{ id, accepted, latest, from, to, step,
 *   samples, series }`. `latest` is `{ index, value }` with the newest sample
 *   in full, or null. `samples` is the number of samples in the range. Each
 *   of `series` is a list of [start of the step in ms, value or null]:
 *   `p50` and `p99` of the event loop lag (the median p50 and the largest
 *   p99), `responses` and `timeouts` of all DHT nodes, and `attempted` and
 *   `opened` connections of all swarms. Null if the collector did not accept
 *   this install.
 * @throws If the id or the range is not valid.
 */
exports.history = async function history(collector, id, { range }, now = Date.now()) {
  if (!isId(id)) throw new Error('not a valid install: ' + id)
  if (!RANGES.has(range)) throw new Error('not a valid range: ' + range)

  const info = await collector.install(id)
  if (info === null) return null

  const step = RANGES.get(range)
  const from = now - range - ((now - range) % step)

  // One step more: its last sample is what the first one of the range adds to
  const entries = await collector.samples(id, { from: from - step, to: now, wait: WAIT })

  const steps = new Map() // start -> what its samples have
  let previous = null
  let count = 0

  for (const { value } of entries) {
    const { sample } = totals.read(value)
    if (sample === null) continue

    const changes = previous === null ? null : totals.change(sample, previous)
    previous = sample
    if (sample.time < from) continue
    count++

    const start = sample.time - (sample.time % step)
    if (!steps.has(start)) steps.set(start, { p50: [], p99: [], counters: null })
    const at = steps.get(start)

    const { loopLag } = sample.values
    if (loopLag && loopLag.p50 !== undefined) at.p50.push(loopLag.p50)
    if (loopLag && loopLag.p99 !== undefined) at.p99.push(loopLag.p99)

    // Null if a counter went down: the sample does not count
    if (changes !== null) at.counters = add(at.counters, counters(changes))
  }

  const series = { p50: [], p99: [], responses: [], timeouts: [], attempted: [], opened: [] }
  for (let start = from; start <= now; start += step) {
    const at = steps.get(start)
    series.p50.push([start, at && at.p50.length > 0 ? median(at.p50) : null])
    series.p99.push([start, at && at.p99.length > 0 ? Math.max(...at.p99) : null])
    for (const name of ['responses', 'timeouts', 'attempted', 'opened']) {
      series[name].push([start, at && at.counters !== null ? at.counters[name] : null])
    }
  }

  return {
    id,
    accepted: info.accepted,
    latest: info.latest,
    from,
    to: now,
    step,
    samples: count,
    series
  }
}

// The counters of one sample that the page shows, of all DHT nodes and of all
// swarms
function counters(values) {
  const sum = { responses: 0, timeouts: 0, attempted: 0, opened: 0 }

  for (const node of Object.values(values.dht || {})) {
    sum.responses += node.requests?.responses || 0
    sum.timeouts += node.requests?.timeouts || 0
  }
  for (const swarm of Object.values(values.swarms || {})) {
    sum.attempted += swarm.connects?.client?.attempted || 0
    sum.opened += (swarm.connects?.client?.opened || 0) + (swarm.connects?.server?.opened || 0)
  }
  return sum
}

function add(sum, more) {
  if (sum === null) return more
  for (const name of Object.keys(sum)) sum[name] += more[name]
  return sum
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length / 2) - 1]
}

// The main fields of a sample. A sample comes from an install, so each field
// can be anything.
function brief(value) {
  if (!isObject(value)) return null
  return {
    time: number(value.time),
    version: string(value.version),
    platform: string(value.platform),
    process: string(value.process)
  }
}

function parse(value) {
  try {
    const json = JSON.parse(b4a.toString(value))
    return isObject(json) ? json : {}
  } catch {
    return {}
  }
}

function isId(value) {
  return typeof value === 'string' && ID.test(value)
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function number(value) {
  return Number.isFinite(value) ? value : null
}

function string(value) {
  return typeof value === 'string' ? value : null
}
