// The numbers of the chart "DHT requests per 5 minutes", from the rows of a
// totals database. Requests are counters, so they can be added up over all
// groups (version, platform, process) and over all DHT nodes of an install.
const b4a = require('b4a')

const MINUTE = 60_000
const RANGE = 2 * 60 * MINUTE

// Every total, as agg/<version>/<platform>/<process>/<start of the 5 minutes>
const TOTALS = { gte: b4a.from('agg/'), lt: b4a.from('agg0') }

/**
 * @param {Hyperbee} bee - The rows of a totals database.
 * @param {object} [opts]
 * @param {number} [opts.now] - End of the range, in ms.
 * @param {number} [opts.range] - Length of the range, in ms.
 * @returns {Promise<{ newest: string | null, points: Array }>} `newest` is the
 *   start of the newest total in the database, such as 2026-12-02T10:05 (UTC).
 *   Each point is [start, responses, timeouts], sorted by start. 5 minutes
 *   without a total have no point. A number is null if no total had it.
 */
module.exports = async function dhtRequests(bee, { now = Date.now(), range = RANGE } = {}) {
  const oldest = startOf(now - range)
  const points = new Map()
  let newest = null

  for await (const { key, value } of bee.createReadStream(TOTALS)) {
    const path = b4a.toString(key)
    const start = path.slice(path.lastIndexOf('/') + 1)
    if (newest === null || start > newest) newest = start
    if (start < oldest) continue

    if (!points.has(start)) points.set(start, [start, null, null])
    const point = points.get(start)

    for (const node of Object.values(parse(value).dht || {})) {
      const requests = (node && node.requests) || {}
      if (typeof requests.responses === 'number') point[1] = (point[1] || 0) + requests.responses
      if (typeof requests.timeouts === 'number') point[2] = (point[2] || 0) + requests.timeouts
    }
  }

  return { newest, points: [...points.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1)) }
}

// Such as 2026-12-02T10:05, the same text as in the keys
function startOf(time) {
  return new Date(time - (time % (5 * MINUTE))).toISOString().slice(0, 16)
}

function parse(value) {
  try {
    return JSON.parse(b4a.toString(value)) || {}
  } catch {
    return {}
  }
}
