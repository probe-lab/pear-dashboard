// All totals of a totals database in memory, and the series that the charts
// of the window show. The start of a period is the last part of a key, so a
// range read cannot pick a time: each read goes over all `agg/` rows.
const b4a = require('b4a')
const Shared = require('pear-metrics-collector/lib/shared')
const rollup = require('./rollup')

const MINUTE = 60_000

// Every total, as agg/<version>/<platform>/<process>/<length>/<start>
const TOTALS = { gte: b4a.from('agg/'), lt: b4a.from('agg0') }

// The lengths of the periods that the collector counts, by their name in the
// keys
const LENGTHS = { '5m': 5 * MINUTE, '1h': 60 * MINUTE, '1d': 24 * 60 * MINUTE }

// The steps that a series can have, and its limits. A step of 15 minutes or 6
// hours adds up the totals of its 5 minutes or hours (see source).
const STEPS = [5, 15, 60, 6 * 60, 24 * 60].map((minutes) => minutes * MINUTE)
const MAX_RANGE = 90 * 24 * 60 * MINUTE
const MAX_POINTS = 2016 // 7 days of 5 minutes

const GROUP = ['version', 'platform', 'process']

module.exports = class Totals {
  constructor() {
    this.rows = new Map() // by key
  }

  /**
   * Reads all totals again. A row that did not change is not parsed again.
   *
   * @param {Hyperbee} bee - The rows of a totals database.
   * @param {{ key: string, value: object }[]} [pending] - Totals that a
   *   collector counted and did not write yet, as Collector.pending() gives
   *   them. One replaces the row of the database with the same key if it
   *   counts more samples, as the count step of the collector does it.
   */
  async read(bee, pending = []) {
    const rows = new Map()

    for await (const { key, value } of bee.createReadStream(TOTALS)) {
      const path = b4a.toString(key)
      const text = b4a.toString(value)

      const known = this.rows.get(path)
      if (known !== undefined && known.text === text) {
        rows.set(path, known)
        continue
      }

      const row = parse(path, text)
      if (row !== null) rows.set(path, row)
    }

    for (const { key, value } of pending) {
      const written = rows.get(key)
      if (written !== undefined && samples(written.value) >= samples(value)) continue

      const row = parseKey(key)
      if (row !== null && isObject(value)) {
        rows.set(key, { ...row, text: null, value, pending: true })
      }
    }

    this.rows = rows
  }

  /**
   * What the window needs to know before it asks for a series.
   *
   * @returns {object} `newest` and `oldest` are the starts of the newest and
   *   the oldest 5 minutes with a total, such as 2026-12-02T10:05 (UTC), or
   *   null. `rows` counts the totals of all lengths. The lists are sorted.
   *   `dht` and `swarms` are the names in the totals, such as 'game'.
   *   `pending` is the number of totals that are not in the database yet.
   */
  summary() {
    let newest = null
    let oldest = null
    let pending = 0
    const lists = { version: new Set(), platform: new Set(), process: new Set() }
    const dht = new Set()
    const swarms = new Set()

    for (const row of this.rows.values()) {
      if (row.length === LENGTHS['5m']) {
        if (newest === null || row.start > newest) newest = row.start
        if (oldest === null || row.start < oldest) oldest = row.start
      }
      if (row.pending) pending++
      for (const name of GROUP) lists[name].add(row[name])
      for (const name of names(row.value.dht)) dht.add(name)
      for (const name of names(row.value.swarms)) swarms.add(name)
    }

    return {
      rows: this.rows.size,
      pending,
      newest: newest === null ? null : toText(newest),
      oldest: oldest === null ? null : toText(oldest),
      versions: [...lists.version].sort(byVersion),
      platforms: [...lists.platform].sort(),
      processes: [...lists.process].sort(),
      dht: [...dht].sort(),
      swarms: [...swarms].sort()
    }
  }

  /**
   * Totals per step over a time range, such as per hour over the last 7 days.
   * A step reads the totals of the longest period that fits in it: 5
   * minutes, an hour or a day. The totals of the groups in the same period
   * are added up first, then the periods in a step (see lib/rollup.js). A
   * step of one period has the total of the collector.
   *
   * @param {object} query
   * @param {number} query.range - Length of the time range in ms. It ends now.
   * @param {number} query.step - In ms, one of 5 minutes, 15 minutes, 1 hour,
   *   6 hours and 1 day.
   * @param {object} [query.filter] - Only the groups with these values, such
   *   as { version: '1.0.0' }. A missing value is all.
   * @param {string | null} [query.by] - 'version', 'platform' or 'process':
   *   one series per value. Null is one series of all groups.
   * @param {number} [now]
   * @returns {{ from: number, to: number, step: number, series: Array }}
   *   Each series is { name, points }, and each point is [start, total], with
   *   the start in ms and the total null for a step without a total. `name`
   *   is null without `by`.
   * @throws If the query is not valid.
   */
  series({ range, step, filter = {}, by = null }, now = Date.now()) {
    if (!STEPS.includes(step)) throw new Error('not a valid step: ' + step)
    if (!Number.isSafeInteger(range) || range <= 0 || range > MAX_RANGE) {
      throw new Error('not a valid range: ' + range)
    }
    if (by !== null && !GROUP.includes(by)) throw new Error('not a valid group: ' + by)
    if (range / step > MAX_POINTS) throw new Error('too many points, take a longer step')

    const from = now - range - ((now - range) % step)
    const to = now

    // Per series, per step, per period: the totals of the groups
    const series = new Map()
    const length = source(step)

    for (const row of this.rows.values()) {
      if (row.length !== length) continue
      if (row.start < from || row.start > to) continue
      if (!GROUP.every((name) => !filter[name] || filter[name] === row[name])) continue

      const name = by === null ? null : row[by]
      if (!series.has(name)) series.set(name, new Map())
      const steps = series.get(name)

      const start = row.start - (row.start % step)
      if (!steps.has(start)) steps.set(start, new Map())
      const buckets = steps.get(start)

      if (!buckets.has(row.start)) buckets.set(row.start, [])
      buckets.get(row.start).push(row.value)
    }

    // A chart with no total still has its time axis
    if (by === null && series.size === 0) series.set(null, new Map())

    const result = []
    for (const [name, steps] of series) {
      const points = []
      for (let start = from; start <= to; start += step) {
        const buckets = steps.get(start)
        if (buckets === undefined) {
          points.push([start, null])
          continue
        }
        const totals = [...buckets.values()].map((values) => rollup.groups(values))
        points.push([start, rollup.time(totals)])
      }
      result.push({ name, points })
    }

    result.sort((a, b) => (a.name === null ? 0 : byVersion(a.name, b.name)))
    return { from, to, step, series: result }
  }
}

module.exports.STEPS = STEPS
module.exports.source = source

/**
 * The length of the totals that a step adds up: the longest period of the
 * collector that fits in it a whole number of times.
 *
 * @param {number} step - In ms.
 * @returns {number} In ms.
 */
function source(step) {
  return Math.max(...Object.values(LENGTHS).filter((length) => step % length === 0))
}

// A row of a total, or null if the key or the value is not one
function parse(path, text) {
  const row = parseKey(path)
  if (row === null) return null

  let value = null
  try {
    value = Shared.value(b4a.from(text))
  } catch {
    return null
  }
  if (!isObject(value)) return null

  return { ...row, text, value }
}

// The group, the length and the start of
// agg/<version>/<platform>/<process>/<length>/<start>
function parseKey(path) {
  const parts = path.split('/')
  if (parts.length !== 6 || parts[0] !== 'agg' || !Object.hasOwn(LENGTHS, parts[4])) return null

  const length = LENGTHS[parts[4]]
  const start = Date.parse(parts[5] + ':00Z')
  if (!Number.isSafeInteger(start) || start % length !== 0) return null

  return { version: parts[1], platform: parts[2], process: parts[3], length, start }
}

// The number of samples in a total
function samples(value) {
  return Number.isSafeInteger(value.samples) ? value.samples : 0
}

function isObject(value) {
  return typeof value === 'object' && value !== null
}

function names(object) {
  return typeof object === 'object' && object !== null ? Object.keys(object) : []
}

// Such as 2026-12-02T10:05, the same text as in the keys
function toText(time) {
  return new Date(time).toISOString().slice(0, 16)
}

// 1.10.0 after 1.9.0. Names that are not numbers sort as text.
function byVersion(a, b) {
  return a.localeCompare(b, 'en', { numeric: true })
}
