// Shows one dashboard of dashboards.js: its settings, stat tiles and charts.
// It asks the worker for one series of all groups, and for one more per
// group (version, platform, process) that a chart splits by.
import { createChart } from './chart.js'
import { h } from './dom.js'
import { UNITS, duration } from './format.js'
import { settings, source, toolbar } from './toolbar.js'

const COLORS = 8 // --series-1 to --series-8; more series fold into "Other"

/**
 * @param {object} dashboard - An entry of DASHBOARDS.
 * @param {HTMLElement} el
 * @param {object} page - See app.js.
 * @returns {{ refresh: () => void, tick: () => void, destroy: () => void }}
 */
export function renderDashboard(dashboard, el, page) {
  const current = settings(page.params)
  const summary = page.state().summary
  const charts = []
  let generation = 0 // answers of an earlier refresh are dropped

  const tiles = (dashboard.stats || []).map((stat) => {
    const value = h('div', { class: 'stat-value' }, '–')
    const tile = h(
      'div',
      { class: 'stat', title: stat.hint || null },
      h('div', { class: 'label' }, stat.title),
      value,
      stat.hint ? h('div', { class: 'stat-hint' }, stat.hint) : null
    )
    return { stat, tile, value }
  })

  const panels = dashboard.panels.map((panel) => {
    const plot = h('div', { class: 'chart' })
    const empty = h('div', { class: 'empty' }, 'No totals in this time range')
    const card = h(
      'section',
      { class: 'card panel' + (panel.wide ? ' wide' : '') },
      h('h2', {}, panel.title),
      h('p', { class: 'label' }, subtitle(panel, current)),
      h('div', { class: 'plot' }, plot, empty)
    )
    const chart = createChart(plot)
    charts.push(chart)
    return { panel, card, chart, empty }
  })

  el.replaceChildren(
    h(
      'header',
      { class: 'page-head' },
      h('h1', {}, dashboard.title),
      h('p', { class: 'description' }, dashboard.description)
    ),
    toolbar({ params: page.params, summary, variables: dashboard.variables }),
    tiles.length > 0
      ? h(
          'div',
          { class: 'stats' },
          tiles.map(({ tile }) => tile)
        )
      : null,
    h(
      'div',
      { class: 'panels' },
      panels.map(({ card }) => card)
    )
  )

  async function refresh() {
    const mine = ++generation
    const groups = [null, ...new Set(dashboard.panels.map((panel) => panel.by || null))]
    const base = {
      type: 'series',
      range: current.rangeMs,
      step: current.stepMs,
      filter: current.filter
    }

    let results = null
    try {
      results = await Promise.all(groups.map((by) => page.query({ ...base, by })))
    } catch (err) {
      if (mine === generation) page.error(err.message)
      return
    }
    if (mine !== generation) return

    const byGroup = new Map(groups.map((by, i) => [by, results[i]]))
    const all = byGroup.get(null)
    const totals = all.series[0].points.map(([, total]) => total).filter((total) => total !== null)

    for (const { stat, value } of tiles) {
      const number = totals.length === 0 ? undefined : stat.value(totals, current.ctx)
      value.textContent = Number.isFinite(number) ? UNITS[stat.unit].full(number) : '–'
    }

    for (const { panel, chart, empty } of panels) {
      const result = byGroup.get(panel.by || null)
      const series = panel.by
        ? splitSeries(panel, result, current.ctx)
        : fixedSeries(panel, result, current.ctx)
      const shown = chart.render({
        from: result.from,
        to: result.to,
        step: result.step,
        series,
        unit: UNITS[panel.unit],
        stack: panel.stack
      })
      empty.style.display = shown === 0 ? 'flex' : 'none'
    }
  }

  refresh()

  return {
    refresh,
    tick: refresh,
    destroy() {
      generation++
      for (const chart of charts) chart.dispose()
    }
  }
}

// A chart with its own list of series
function fixedSeries(panel, result, ctx) {
  const points = result.series[0].points
  return panel.series.map((series, i) => ({
    name: series.name,
    color: color(i),
    data: points.map(([start, total]) => [start, valueOf(series.value, total, ctx)])
  }))
}

// A chart with one series per group. Past the number of colors, the groups
// with the smallest sum fold into "Other".
function splitSeries(panel, result, ctx) {
  let series = result.series.map(({ name, points }) => {
    const data = points.map(([start, total]) => [start, valueOf(panel.value, total, ctx)])
    const sum = data.reduce((total, [, value]) => total + (value ?? 0), 0)
    return { name, data, sum }
  })

  if (series.length > COLORS) {
    series.sort((a, b) => b.sum - a.sum)
    const rest = series.slice(COLORS - 1)
    const other = rest[0].data.map(([start], i) => {
      const values = rest.map(({ data }) => data[i][1]).filter((value) => value !== null)
      return [start, values.length === 0 ? null : values.reduce((a, b) => a + b, 0)]
    })
    const kept = series
      .slice(0, COLORS - 1)
      .sort(
        (a, b) =>
          result.series.findIndex((s) => s.name === a.name) -
          result.series.findIndex((s) => s.name === b.name)
      )
    series = [...kept, { name: 'Other', data: other, other: true }]
  }

  // In the order of the worker, by name, so a color stays with its group
  // while the time range changes
  return series.map(({ name, data, other }, i) => ({
    name,
    data,
    color: other ? cssColor('--series-other') : color(i)
  }))
}

function valueOf(fn, total, ctx) {
  if (total === null) return null
  const value = fn(total, ctx)
  return Number.isFinite(value) ? value : null
}

function subtitle(panel, { stepMs }) {
  const parts = ['Per ' + duration(stepMs)]
  if (panel.subtitle) parts.push(panel.subtitle)

  // Installs do not add up over time (see lib/rollup.js)
  const length = source(stepMs)
  if (panel.installs && length !== stepMs) parts.push(`Most in any ${duration(length)} of a step`)
  return parts.join(' / ')
}

function color(i) {
  return cssColor('--series-' + ((i % COLORS) + 1))
}

function cssColor(name) {
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
