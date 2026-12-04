// The chart "DHT requests per 5 minutes": two lines over the last 2 hours.
// 5 minutes without a total are a gap in the line, not a zero.
const echarts = window.echarts

const MINUTE = 60_000
const BUCKET = 5 * MINUTE
const RANGE = 2 * 60 * MINUTE

const SERIES = [
  { name: 'Responses', index: 1, color: '--series-1' },
  { name: 'Timeouts', index: 2, color: '--series-2' }
]

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const number = new Intl.NumberFormat()

/**
 * @param {HTMLElement} el - Gets the chart.
 * @param {HTMLElement} empty - Shown while the range has no total.
 * @returns {{ render: (points: Array) => void }} `points` as
 *   lib/dht-requests.js makes them: [start, responses, timeouts], with the
 *   start such as 2026-12-02T10:05 (UTC).
 */
export function createChart(el, empty) {
  const chart = echarts.init(el)
  let last = null // nothing to draw before the first state

  new window.ResizeObserver(() => chart.resize()).observe(el)

  // The text in the chart is drawn, so it does not change by itself when a
  // font from the style sheet is there
  document.fonts.addEventListener('loadingdone', () => {
    if (last !== null) render(last)
  })

  function render(points) {
    last = points

    const now = Date.now()
    const current = now - (now % BUCKET)
    const from = current - RANGE
    const totals = new Map(points.map((point) => [Date.parse(point[0] + ':00Z'), point]))
    const css = window.getComputedStyle(document.documentElement)
    const color = (name) => css.getPropertyValue(name).trim()

    const ticks = {
      color: color('--text-muted'),
      fontFamily: color('--font-mono'),
      fontSize: 11
    }

    let shown = 0
    const series = SERIES.map(({ name, index, color: seriesColor }) => {
      const data = []
      for (let start = from; start <= current; start += BUCKET) {
        const point = totals.get(start)
        data.push([start, point ? point[index] : null])
      }

      // The line ends at its newest value, and so does its label
      while (data.length > 0 && data[data.length - 1][1] === null) data.pop()
      shown += data.filter(([, value]) => value !== null).length

      return {
        name,
        type: 'line',
        data,
        connectNulls: false,
        // Also a total between two gaps must show, so every value has a dot
        showSymbol: true,
        symbol: 'circle',
        symbolSize: 8,
        lineStyle: { width: 2, cap: 'round', join: 'round' },
        itemStyle: { color: color(seriesColor), borderColor: color('--surface'), borderWidth: 2 },
        emphasis: { disabled: true },
        endLabel: {
          show: true,
          formatter: ({ value }) => `${name} ${number.format(value[1])}`,
          color: color('--text-primary'),
          distance: 4,
          // On the surface color, so the axis line does not cross a label at 0
          backgroundColor: color('--surface'),
          padding: [3, 4]
        },
        labelLayout: { moveOverlap: 'shiftY' }
      }
    })

    empty.style.display = shown === 0 ? 'flex' : 'none'

    chart.setOption(
      {
        animation: false,
        textStyle: { fontFamily: color('--font-sans'), fontSize: 13 },
        grid: { left: 8, right: 110, top: 40, bottom: 8, containLabel: true },
        legend: {
          top: 0,
          left: 0,
          icon: 'roundRect',
          itemWidth: 16,
          itemHeight: 3,
          itemGap: 16,
          // Without the ring that the dots have: it would cover the stroke
          itemStyle: { borderWidth: 0 },
          selectedMode: false,
          textStyle: { color: color('--text-secondary') }
        },
        xAxis: {
          type: 'time',
          min: from,
          max: current + BUCKET,
          axisLine: { lineStyle: { color: color('--axis') } },
          axisTick: { show: false },
          axisLabel: {
            ...ticks,
            formatter: (value) => time.format(value),
            hideOverlap: true,
            // It would be under the label at the end of a line
            showMaxLabel: false
          },
          splitLine: { show: false }
        },
        yAxis: {
          type: 'value',
          min: 0,
          minInterval: 1,
          axisLabel: ticks,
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
          formatter: (params) => tooltip(params, color)
        },
        series
      },
      { notMerge: true }
    )
  }

  return { render }
}

// The time first, then one row per line: a short stroke in its color, the
// value, the name
function tooltip(params, color) {
  const box = document.createElement('div')
  const start = params[0].value[0]

  const head = document.createElement('div')
  head.textContent = time.formatRange(start, start + BUCKET)
  head.style.cssText = `color: ${color('--text-muted')}; font: 11px ${color('--font-mono')}; margin-bottom: 4px`
  box.append(head)

  for (const { seriesName, value, color: seriesColor } of params) {
    const row = document.createElement('div')
    row.style.cssText = 'display: flex; align-items: center; gap: 8px'

    const key = document.createElement('span')
    key.style.cssText = `width: 12px; height: 2px; border-radius: 1px; background: ${seriesColor}`

    const amount = document.createElement('strong')
    amount.textContent = value[1] === null ? 'no total' : number.format(value[1])

    const name = document.createElement('span')
    name.textContent = seriesName
    name.style.color = color('--text-secondary')

    row.append(key, amount, name)
    box.append(row)
  }

  return box
}
