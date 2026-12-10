// The settings above the charts of a dashboard: the time range, the step,
// the filters by group, and the variables of the dashboard. They are in the
// URL, see router.js.
import { h } from './dom.js'
import { set } from './router.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const RANGES = {
  '1h': HOUR,
  '6h': 6 * HOUR,
  '24h': DAY,
  '7d': 7 * DAY,
  '30d': 30 * DAY,
  '90d': 90 * DAY
}
// The steps that lib/totals.js knows
export const STEPS = { '5m': 5 * MINUTE, '15m': 15 * MINUTE, '1h': HOUR, '6h': 6 * HOUR, '1d': DAY }

// The lengths of the periods that the collector counts
const LENGTHS = [5 * MINUTE, HOUR, DAY]

/**
 * The length of the totals that a step adds up, as in lib/totals.js: the
 * longest period that fits in it a whole number of times.
 */
export function source(step) {
  return Math.max(...LENGTHS.filter((length) => step % length === 0))
}

/**
 * The grace time of the totals of a step: after the end of a period, the
 * time in which the collector still counts late samples in its total. The
 * length of the period, and at least 1 hour.
 */
export function grace(step) {
  return Math.max(source(step), HOUR)
}

const DEFAULT_RANGE = '6h'
const AUTO_POINTS = 200 // the auto step is the shortest with at most this many points
const MAX_POINTS = 2016 // as in lib/totals.js

const FILTERS = [
  { param: 'version', list: 'versions', label: 'Version', all: 'All versions' },
  { param: 'platform', list: 'platforms', label: 'Platform', all: 'All platforms' },
  { param: 'process', list: 'processes', label: 'Process', all: 'All processes' }
]

const VARIABLES = {
  dht: { list: 'dht', label: 'DHT node', all: 'All DHT nodes' },
  swarm: { list: 'swarms', label: 'Swarm', all: 'All swarms' }
}

/**
 * The settings of the URL, checked, with the defaults filled in.
 *
 * @returns {{ range: string, step: string, rangeMs: number, stepMs: number,
 *   auto: boolean, filter: object, ctx: object }}
 */
export function settings(params) {
  const range = Object.hasOwn(RANGES, params.range) ? params.range : DEFAULT_RANGE
  const rangeMs = RANGES[range]
  const auto = !Object.hasOwn(STEPS, params.step) || !allowed(rangeMs, STEPS[params.step])
  const step = auto ? autoStep(rangeMs) : params.step

  const filter = {}
  for (const { param } of FILTERS) filter[param] = params[param] || null

  const ctx = {}
  for (const name of Object.keys(VARIABLES)) ctx[name] = params[name] || ''

  return { range, step, rangeMs, stepMs: STEPS[step], auto, filter, ctx }
}

/**
 * @param {object} opts
 * @param {object} opts.params - Of the URL.
 * @param {object} opts.summary - From the metrics state.
 * @param {string[]} [opts.variables] - Of the dashboard.
 * @returns {HTMLElement}
 */
export function toolbar({ params, summary, variables = [] }) {
  const current = settings(params)

  const ranges = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': 'Time range' },
    Object.keys(RANGES).map((range) =>
      h(
        'button',
        {
          class: range === current.range ? 'active' : null,
          'aria-pressed': String(range === current.range),
          onclick: () => set({ range })
        },
        range
      )
    )
  )

  const steps = select(
    'Step',
    [
      { value: '', text: 'Auto: per ' + autoStep(current.rangeMs) },
      ...Object.keys(STEPS).map((step) => ({
        value: step,
        text: 'Per ' + step,
        disabled: !allowed(current.rangeMs, STEPS[step])
      }))
    ],
    current.auto ? '' : current.step,
    (step) => set({ step })
  )

  const filters = FILTERS.map(({ param, list, label, all }) =>
    select(label, options(summary[list], params[param], all), params[param] || '', (value) =>
      set({ [param]: value })
    )
  )

  const vars = variables.map((name) => {
    const { list, label, all } = VARIABLES[name]
    return select(label, options(summary[list], params[name], all), params[name] || '', (value) =>
      set({ [name]: value })
    )
  })

  return h(
    'div',
    { class: 'toolbar' },
    ranges,
    steps,
    h('span', { class: 'toolbar-gap' }),
    ...vars,
    ...filters
  )
}

// 'All' and the values of the totals. A value from the URL that the totals do
// not have stays, so the filter shows what it does.
function options(values, chosen, all) {
  const list = [...values]
  if (chosen && !list.includes(chosen)) list.push(chosen)
  return [{ value: '', text: all }, ...list.map((value) => ({ value, text: value }))]
}

function select(label, items, value, onchange) {
  const el = h(
    'select',
    { 'aria-label': label, onchange: (event) => onchange(event.target.value) },
    items.map((item) =>
      h(
        'option',
        { value: item.value, disabled: item.disabled, selected: item.value === value },
        item.text
      )
    )
  )
  return el
}

function allowed(range, step) {
  return step <= range && range / step <= MAX_POINTS
}

function autoStep(range) {
  for (const [name, step] of Object.entries(STEPS)) {
    if (range / step <= AUTO_POINTS) return name
  }
  return '1d'
}
