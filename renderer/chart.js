// A time chart: one line per series, or stacked areas. A step without a
// total is a gap in the line, not a zero. A step that is not final has a
// hollow dot: its total can still grow, while it runs and in the grace time
// after it.
import { axisTime, stepRange } from './format.js'
import { grace } from './toolbar.js'

const echarts = window.echarts

const MINUTE = 60_000
const DOTS = 200 // more points than this have no dot each
const LABELS = 4 // more series than this have no label at their end

/**
 * @param {HTMLElement} el - Gets the chart.
 * @returns {{ render: (opts: object) => number, dispose: () => void }}
 *   render() draws and returns the number of values that it shows.
 */
export function createChart(el) {
  const chart = echarts.init(el)
  let last = null // nothing to draw before the first render

  const observer = new window.ResizeObserver(() => chart.resize())
  observer.observe(el)

  // The text in the chart is drawn, so it does not change by itself when a
  // font from the style sheet is there
  const redraw = () => last !== null && render(last)
  document.fonts.addEventListener('loadingdone', redraw)

  /**
   * @param {object} opts
   * @param {number} opts.from - Start of the first step, in ms.
   * @param {number} opts.to - Now, in ms.
   * @param {number} opts.step - In ms.
   * @param {Array} opts.series - { name, color, data }, with data as
   *   [start, value or null] per step.
   * @param {object} opts.unit - From UNITS in format.js.
   * @param {boolean} [opts.stack] - Stacked areas, for parts of a whole.
   */
  function render(opts) {
    last = opts

    const { from, to, step, unit, stack = false } = opts
    const css = window.getComputedStyle(document.documentElement)
    const color = (name) => css.getPropertyValue(name).trim()
    const surface = color('--surface')

    const ticks = { color: color('--text-muted'), fontFamily: color('--font-mono'), fontSize: 11 }
    // The collector writes a total 1 to 2 minutes after the end of its
    // period, and counts it one more time 1 to 2 minutes after the grace time,
    // with the samples that came late
    const running = (start) => start + step + 2 * MINUTE > to
    const open = (start) => start + step + grace(step) + 2 * MINUTE > to
    const many = opts.series.length > 0 && opts.series[0].data.length > DOTS
    const labels = !stack && opts.series.length <= LABELS

    let shown = 0
    const series = opts.series.map(({ name, color: stroke, data }) => {
      data = data.map(([start, value]) => {
        if (value === null || !open(start)) return [start, value]
        return {
          value: [start, value],
          symbol: 'emptyCircle',
          itemStyle: { color: surface, borderColor: stroke }
        }
      })

      // The line ends at its newest value, and so does its label
      while (data.length > 0 && valueOf(data[data.length - 1]) === null) data.pop()
      shown += data.filter((item) => valueOf(item) !== null).length

      return {
        name,
        type: 'line',
        data,
        stack: stack ? 'total' : undefined,
        areaStyle: stack ? { opacity: 0.3 } : undefined,
        connectNulls: false,
        // Also a total between two gaps must show, so every value has a dot
        showSymbol: !many,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 2, cap: 'round', join: 'round', color: stroke },
        itemStyle: { color: stroke, borderColor: surface, borderWidth: 2 },
        emphasis: { disabled: true },
        endLabel: {
          show: labels,
          formatter: ({ value }) => `${name} ${unit.full(value[1])}`,
          color: color('--text-primary'),
          distance: 4,
          // On the surface color, so the axis line does not cross a label at 0
          backgroundColor: surface,
          padding: [3, 4]
        },
        labelLayout: { moveOverlap: 'shiftY' }
      }
    })

    chart.setOption(
      {
        animation: false,
        textStyle: { fontFamily: color('--font-sans'), fontSize: 13 },
        grid: {
          left: 8,
          right: labels ? 150 : 16,
          top: series.length > 1 ? 40 : 12,
          bottom: 8,
          containLabel: true
        },
        legend: {
          show: series.length > 1,
          type: 'scroll',
          top: 0,
          left: 0,
          icon: 'roundRect',
          itemWidth: 16,
          itemHeight: 3,
          itemGap: 16,
          // Without the ring that the dots have: it would cover the stroke
          itemStyle: { borderWidth: 0 },
          selectedMode: false,
          textStyle: { color: color('--text-secondary') },
          pageTextStyle: { color: color('--text-secondary') }
        },
        xAxis: {
          type: 'time',
          min: from,
          max: Math.max(from, to - (to % step)) + step,
          axisLine: { lineStyle: { color: color('--axis') } },
          axisTick: { show: false },
          axisLabel: {
            ...ticks,
            formatter: (value) => axisTime(value, step),
            hideOverlap: true,
            // It would be under the label at the end of a line
            showMaxLabel: false
          },
          splitLine: { show: false }
        },
        yAxis: {
          type: 'value',
          min: 0,
          minInterval: unit.integer ? 1 : 0,
          axisLabel: { ...ticks, formatter: (value) => unit.axis(value) },
          splitLine: { lineStyle: { color: color('--grid'), type: 'solid', width: 1 } }
        },
        tooltip: {
          trigger: 'axis',
          axisPointer: {
            type: 'line',
            snap: true,
            lineStyle: { color: color('--axis'), type: 'solid' }
          },
          backgroundColor: color('--raised'),
          borderColor: color('--grid'),
          textStyle: { color: color('--text-primary'), fontFamily: color('--font-sans') },
          formatter: (params) => tooltip(params, { step, unit, open, running, color })
        },
        series
      },
      { notMerge: true }
    )

    return shown
  }

  function dispose() {
    observer.disconnect()
    document.fonts.removeEventListener('loadingdone', redraw)
    chart.dispose()
  }

  return { render, dispose }
}

function valueOf(item) {
  return Array.isArray(item) ? item[1] : item.value[1]
}

// The time first, then one row per line: a short stroke in its color, the
// value, the name
function tooltip(params, { step, unit, open, running, color }) {
  const box = document.createElement('div')
  const start = params[0].value[0]

  const head = document.createElement('div')
  const state = running(start) ? ' (not over yet)' : open(start) ? ' (can still change)' : ''
  head.textContent = stepRange(start, step) + state
  head.style.cssText = `color: ${color('--text-muted')}; font: 11px ${color('--font-mono')}; margin-bottom: 4px`
  box.append(head)

  for (const { seriesName, value, color: stroke } of params) {
    const row = document.createElement('div')
    row.style.cssText = 'display: flex; align-items: center; gap: 8px'

    const key = document.createElement('span')
    key.style.cssText = `width: 12px; height: 2px; border-radius: 1px; background: ${stroke}`

    const amount = document.createElement('strong')
    amount.textContent = value[1] === null ? 'no total' : unit.full(value[1])

    const name = document.createElement('span')
    name.textContent = seriesName
    name.style.color = color('--text-secondary')

    row.append(key, amount, name)
    box.append(row)
  }

  return box
}
