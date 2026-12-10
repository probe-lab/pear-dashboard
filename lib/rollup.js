// Adds up totals of a totals database: those of several groups (version,
// platform, process) in the same period, and those of several periods in a
// longer step, such as the 5 minutes of 15 minutes or the hours of 6 hours.
// The collector counts each period from the rows per install, which the
// database does not have. So over time only counters add up exactly. The
// other values are a close guess, see `combine`. A step of one period, such
// as 1 hour, has the total of the collector as it is.
const metrics = require('pear-metrics-collector/lib/metrics')
const types = require('pear-metrics-collector/lib/types')

// Values of a total that are not in the metrics, see count() in the
// collector's lib/totals.js
const COUNTER = { kind: 'counter' }
const LEVEL = { kind: 'level' }
const TOTAL = { installs: LEVEL, samples: COUNTER, ...metrics }

/**
 * One total from the totals of several groups in the same period.
 *
 * @param {object[]} totals - Values of rows, as Shared.value() gives them.
 * @returns {object | null} Null if there is no total.
 */
exports.groups = function groups(totals) {
  return combine(TOTAL, totals, 'groups') ?? null
}

/**
 * One total from the totals of several periods, each from groups().
 *
 * @param {object[]} totals
 * @returns {object | null} Null if there is no total.
 */
exports.time = function time(totals) {
  return combine(TOTAL, totals, 'time') ?? null
}

// How the values of one place in the totals become one value:
//
//   counter  how often in the time      the sum
//   level    installs (that had a flag  over groups the sum, as an install
//            or a state)                is in one group. Over time the
//                                       largest: the installs of 15 minutes
//                                       are at least the most in its 5
//                                       minutes.
//   gauge    { p50, p99 } over the      the median of the p50 values and the
//            installs                   largest p99
//
// Undefined if no total has the value.
function combine(schema, values, across) {
  values = values.filter((value) => value !== undefined && value !== null)
  if (values.length === 0) return undefined

  const kind = kindOf(schema)

  if (kind === 'counter') return add(numbers(values))
  if (kind === 'level') return across === 'groups' ? add(numbers(values)) : most(numbers(values))
  if (kind === 'gauge') {
    const p50 = median(numbers(values.map((value) => value.p50)))
    const p99 = most(numbers(values.map((value) => value.p99)))
    return p50 === undefined && p99 === undefined ? undefined : { p50, p99 }
  }

  // A state is { <value>: installs }, a metric with names is { <name>: { installs, ... } }
  const objects = values.filter(isObject)
  const names =
    kind === 'state' || schema.each
      ? new Set(objects.flatMap((object) => Object.keys(object)))
      : Object.keys(schema)

  const combined = {}
  for (const name of names) {
    const child =
      kind === 'state' ? LEVEL : schema.each ? { installs: LEVEL, ...schema.each } : schema[name]
    const value = combine(
      child,
      objects.map((object) => object[name]),
      across
    )
    if (value !== undefined) combined[name] = value
  }
  return Object.keys(combined).length === 0 ? undefined : combined
}

// The types of lib/types.js are made by functions, so a state and a gauge are
// told apart by what they count from no values: a gauge gives { p50, p99 }
// without numbers, a state a 0 for each value.
const kinds = new WeakMap()

function kindOf(schema) {
  if (schema === COUNTER || schema === types.counter) return 'counter'
  if (schema === LEVEL || schema === types.flag) return 'level'
  if (typeof schema.count !== 'function') return 'object'

  if (!kinds.has(schema)) {
    const empty = schema.count([])
    kinds.set(schema, Object.values(empty).every((value) => value === 0) ? 'state' : 'gauge')
  }
  return kinds.get(schema)
}

function numbers(values) {
  return values.filter((value) => Number.isFinite(value))
}

function add(values) {
  return values.length === 0 ? undefined : values.reduce((sum, value) => sum + value, 0)
}

function most(values) {
  return values.length === 0 ? undefined : Math.max(...values)
}

function median(values) {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
