// How numbers and times show in the window. Times are local, totals are kept
// in UTC.
const MINUTE = 60_000

const number = new Intl.NumberFormat()
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const dayTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
})

// The units of a panel: each one formats a value for an axis and in full
export const UNITS = {
  count: {
    integer: true,
    axis: (value) => compact.format(value),
    full: (value) => number.format(Math.round(value * 100) / 100)
  },
  percent: {
    axis: (value) => number.format(Math.round(value * 1000) / 10) + '%',
    full: (value) => number.format(Math.round(value * 1000) / 10) + '%'
  },
  ms: {
    axis: (value) => number.format(value) + ' ms',
    full: (value) => number.format(Math.round(value * 100) / 100) + ' ms'
  }
}

/** A time on an axis with this step: the day for a step of a day or more. */
export function axisTime(value, step) {
  if (step >= 24 * 60 * MINUTE) return day.format(value)
  const date = new Date(value)
  if (date.getHours() === 0 && date.getMinutes() === 0) return day.format(value)
  return time.format(value)
}

/** The time range of one step, such as "Dec 9, 10:00 – 11:00". */
export function stepRange(start, step) {
  if (step >= 24 * 60 * MINUTE) return day.format(start)
  return dayTime.formatRange(start, start + step)
}

/** A start such as 2026-12-02T10:05 (UTC), in local time. */
export function localStart(text) {
  const start = new Date(text + ':00Z')
  if (Number.isNaN(start.getTime())) return text
  const today = start.toDateString() === new Date().toDateString()
  return today ? time.format(start) : dayTime.format(start)
}

/** A time in ms, in local time: without the day if it is today. */
export function localTime(ms) {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return String(ms)
  const today = date.toDateString() === new Date().toDateString()
  return today ? time.format(date) : dayTime.format(date)
}

/** Such as 5m, 1h, 1d. */
export function duration(ms) {
  const minutes = ms / MINUTE
  if (minutes < 60) return minutes + 'm'
  if (minutes < 24 * 60) return minutes / 60 + 'h'
  return minutes / (24 * 60) + 'd'
}

export function count(value) {
  return number.format(value)
}
