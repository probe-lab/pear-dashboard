// The dashboards of the window. A dashboard is only data: to add one, add an
// entry to DASHBOARDS. pages.js puts each one in the side bar.
//
// A dashboard has:
//   id, title, description
//   variables  ['dht'] or ['swarm']: a selector of one DHT node or swarm name
//              from the totals, such as 'game'. Value functions get the
//              selection as ctx.dht and ctx.swarm, '' for all.
//   stats      tiles over the whole time range:
//              { title, unit, hint, value(totals, ctx) } with `totals` the
//              totals of the steps that have one, oldest first
//   panels     charts: { title, subtitle, unit, stack, wide, installs, series }
//              with series [{ name, value(total, ctx) }], or one series per
//              group: { by: 'version' | 'platform' | 'process',
//              value(total, ctx) }. `installs` is true for a chart that
//              counts installs: a step of 15 minutes or 6 hours has the most
//              in any of its 5 minutes or hours, and the subtitle says so.
//
// A total is a value of a row in the totals database, added up over the
// groups and the periods of a step (see lib/rollup.js). A step of 5 minutes,
// 1 hour or 1 day has the periods of the collector of that length. A value function
// returns undefined if the total does not have the value.

export const DASHBOARDS = [
  {
    id: 'overview',
    title: 'Overview',
    description:
      'All installs that sent metrics, and the main numbers of their network and runtime.',
    stats: [
      {
        title: 'Installs',
        unit: 'count',
        hint: 'Most installs in any step of the time range',
        value: (totals) => maxOf(totals, (t) => t.installs)
      },
      {
        title: 'Samples',
        unit: 'count',
        hint: 'Samples that the totals count',
        value: (totals) => sumOf(totals, (t) => t.samples)
      },
      {
        title: 'DHT requests',
        unit: 'count',
        hint: 'Responses and timeouts, all DHT nodes',
        value: (totals) =>
          sumOf(totals, (t) => add(requests(t, '', 'responses'), requests(t, '', 'timeouts')))
      },
      {
        title: 'DHT timeouts',
        unit: 'percent',
        hint: 'Share of the DHT requests without a response',
        value: (totals) =>
          ratio(
            sumOf(totals, (t) => requests(t, '', 'timeouts')),
            sumOf(totals, (t) => add(requests(t, '', 'responses'), requests(t, '', 'timeouts')))
          )
      },
      {
        title: 'Event loop lag',
        unit: 'ms',
        hint: 'Largest p99 of an install',
        value: (totals) => maxOf(totals, (t) => get(t, 'loopLag.p99.p99'))
      }
    ],
    panels: [
      {
        title: 'Installs',
        installs: true,
        unit: 'count',
        wide: true,
        series: [{ name: 'Installs', value: (t) => t.installs }]
      },
      {
        title: 'DHT requests',
        subtitle: 'All DHT nodes of all installs',
        unit: 'count',
        series: [
          { name: 'Responses', value: (t) => requests(t, '', 'responses') },
          { name: 'Timeouts', value: (t) => requests(t, '', 'timeouts') }
        ]
      },
      {
        title: 'Event loop lag p99',
        subtitle: 'The p99 of each install, over the installs',
        unit: 'ms',
        series: [
          { name: 'Typical install', value: (t) => get(t, 'loopLag.p99.p50') },
          { name: 'Worst installs', value: (t) => get(t, 'loopLag.p99.p99') }
        ]
      }
    ]
  },
  {
    id: 'dht',
    title: 'DHT',
    description: 'The DHT nodes of the installs: requests, hole punches and NAT types.',
    variables: ['dht'],
    stats: [
      {
        title: 'Responses',
        unit: 'count',
        value: (totals, ctx) => sumOf(totals, (t) => requests(t, ctx.dht, 'responses'))
      },
      {
        title: 'Timeouts',
        unit: 'count',
        value: (totals, ctx) => sumOf(totals, (t) => requests(t, ctx.dht, 'timeouts'))
      },
      {
        title: 'Timeout rate',
        unit: 'percent',
        value: (totals, ctx) =>
          ratio(
            sumOf(totals, (t) => requests(t, ctx.dht, 'timeouts')),
            sumOf(totals, (t) =>
              add(requests(t, ctx.dht, 'responses'), requests(t, ctx.dht, 'timeouts'))
            )
          )
      },
      {
        title: 'Hole punches',
        unit: 'count',
        value: (totals, ctx) => sumOf(totals, (t) => punches(t, ctx.dht))
      }
    ],
    panels: [
      {
        title: 'Requests',
        unit: 'count',
        series: [
          { name: 'Responses', value: (t, ctx) => requests(t, ctx.dht, 'responses') },
          { name: 'Timeouts', value: (t, ctx) => requests(t, ctx.dht, 'timeouts') }
        ]
      },
      {
        title: 'Timeout rate',
        subtitle: 'Timeouts per request',
        unit: 'percent',
        series: [
          {
            name: 'Timeouts',
            value: (t, ctx) =>
              ratio(
                requests(t, ctx.dht, 'timeouts'),
                add(requests(t, ctx.dht, 'responses'), requests(t, ctx.dht, 'timeouts'))
              )
          }
        ]
      },
      {
        title: 'Hole punches',
        subtitle: 'By the NAT type of the other peer',
        unit: 'count',
        stack: true,
        series: ['consistent', 'random', 'open'].map((type) => ({
          name: capital(type),
          value: (t, ctx) => node(t.dht, ctx.dht, (n) => get(n, 'punches.' + type))
        }))
      },
      {
        title: 'NAT types',
        subtitle: 'DHT nodes with each NAT type',
        installs: true,
        unit: 'count',
        stack: true,
        series: ['open', 'consistent', 'random', 'unknown'].map((type) => ({
          name: capital(type),
          value: (t, ctx) => node(t.dht, ctx.dht, (n) => get(n, 'natType.' + type))
        }))
      },
      {
        title: 'Firewalled',
        subtitle: 'Share of the DHT nodes that are firewalled',
        unit: 'percent',
        wide: true,
        series: [
          {
            name: 'Firewalled',
            value: (t, ctx) =>
              ratio(
                node(t.dht, ctx.dht, (n) => n.firewalled),
                node(t.dht, ctx.dht, (n) => n.installs)
              )
          }
        ]
      }
    ]
  },
  {
    id: 'swarms',
    title: 'Swarms',
    description: 'The connections that the Hyperswarm instances of the installs open.',
    variables: ['swarm'],
    stats: [
      {
        title: 'Attempted',
        unit: 'count',
        hint: 'Connections that the installs tried to open',
        value: (totals, ctx) => sumOf(totals, (t) => connects(t, ctx.swarm, 'client.attempted'))
      },
      {
        title: 'Opened as client',
        unit: 'count',
        value: (totals, ctx) => sumOf(totals, (t) => connects(t, ctx.swarm, 'client.opened'))
      },
      {
        title: 'Success rate',
        unit: 'percent',
        hint: 'Opened per attempted',
        value: (totals, ctx) =>
          ratio(
            sumOf(totals, (t) => connects(t, ctx.swarm, 'client.opened')),
            sumOf(totals, (t) => connects(t, ctx.swarm, 'client.attempted'))
          )
      },
      {
        title: 'Opened as server',
        unit: 'count',
        value: (totals, ctx) => sumOf(totals, (t) => connects(t, ctx.swarm, 'server.opened'))
      }
    ],
    panels: [
      {
        title: 'Client connections',
        unit: 'count',
        series: [
          { name: 'Attempted', value: (t, ctx) => connects(t, ctx.swarm, 'client.attempted') },
          { name: 'Opened', value: (t, ctx) => connects(t, ctx.swarm, 'client.opened') }
        ]
      },
      {
        title: 'Success rate',
        subtitle: 'Client connections opened per attempted',
        unit: 'percent',
        series: [
          {
            name: 'Opened',
            value: (t, ctx) =>
              ratio(
                connects(t, ctx.swarm, 'client.opened'),
                connects(t, ctx.swarm, 'client.attempted')
              )
          }
        ]
      },
      {
        title: 'Server connections',
        subtitle: 'Connections that other peers opened to the installs',
        unit: 'count',
        wide: true,
        series: [{ name: 'Opened', value: (t, ctx) => connects(t, ctx.swarm, 'server.opened') }]
      }
    ]
  },
  {
    id: 'runtime',
    title: 'Runtime',
    description:
      'The event loop lag of the installs. Each sample has the p50 and p99 of its lag. An install counts with the median of its p50 values and its largest p99.',
    stats: [
      {
        title: 'Typical lag',
        unit: 'ms',
        hint: 'Median p50 of an install',
        value: (totals) => medianOf(totals, (t) => get(t, 'loopLag.p50.p50'))
      },
      {
        title: 'Worst p99',
        unit: 'ms',
        hint: 'Largest p99 of an install',
        value: (totals) => maxOf(totals, (t) => get(t, 'loopLag.p99.p99'))
      }
    ],
    panels: [
      {
        title: 'Event loop lag p50',
        subtitle: 'The p50 of each install, over the installs',
        unit: 'ms',
        series: [
          { name: 'Typical install', value: (t) => get(t, 'loopLag.p50.p50') },
          { name: 'Worst installs', value: (t) => get(t, 'loopLag.p50.p99') }
        ]
      },
      {
        title: 'Event loop lag p99',
        subtitle: 'The p99 of each install, over the installs',
        unit: 'ms',
        series: [
          { name: 'Typical install', value: (t) => get(t, 'loopLag.p99.p50') },
          { name: 'Worst installs', value: (t) => get(t, 'loopLag.p99.p99') }
        ]
      },
      {
        title: 'Event loop lag p99 by platform',
        subtitle: 'The typical p99 of an install',
        unit: 'ms',
        wide: true,
        by: 'platform',
        value: (t) => get(t, 'loopLag.p99.p50')
      }
    ]
  },
  {
    id: 'fleet',
    title: 'Fleet',
    description:
      'Where the installs run. An install can be in more than one group in a step, such as after an update, so the parts can add up to more than all installs.',
    stats: [
      {
        title: 'Installs',
        unit: 'count',
        hint: 'Most installs in any step of the time range',
        value: (totals) => maxOf(totals, (t) => t.installs)
      },
      {
        title: 'Samples per install',
        unit: 'count',
        hint: 'Per step, on average',
        value: (totals) =>
          ratio(
            sumOf(totals, (t) => t.samples),
            sumOf(totals, (t) => t.installs)
          )
      }
    ],
    panels: [
      {
        title: 'Installs by version',
        installs: true,
        unit: 'count',
        stack: true,
        wide: true,
        by: 'version',
        value: (t) => t.installs
      },
      {
        title: 'Installs by platform',
        unit: 'count',
        stack: true,
        by: 'platform',
        value: (t) => t.installs
      },
      {
        title: 'Installs by process',
        unit: 'count',
        stack: true,
        by: 'process',
        value: (t) => t.installs
      }
    ]
  }
]

// A number by its path, such as get(total, 'loopLag.p99.p50')
function get(object, path) {
  let value = object
  for (const name of path.split('.')) {
    if (typeof value !== 'object' || value === null) return undefined
    value = value[name]
  }
  return Number.isFinite(value) ? value : undefined
}

// The sum of fn over the selected entries of a metric with names, such as
// total.dht. `selected` is a name, or '' for all.
function node(entries, selected, fn) {
  if (typeof entries !== 'object' || entries === null) return undefined
  const names = selected === '' ? Object.keys(entries) : [selected]
  return add(...names.map((name) => (entries[name] ? fn(entries[name]) : undefined)))
}

function requests(total, selected, kind) {
  return node(total.dht, selected, (n) => get(n, 'requests.' + kind))
}

function punches(total, selected) {
  return node(total.dht, selected, (n) =>
    add(get(n, 'punches.consistent'), get(n, 'punches.random'), get(n, 'punches.open'))
  )
}

function connects(total, selected, path) {
  return node(total.swarms, selected, (n) => get(n, 'connects.' + path))
}

// The sum of the numbers, or undefined if there is none
function add(...values) {
  const numbers = values.filter(Number.isFinite)
  return numbers.length === 0 ? undefined : numbers.reduce((sum, value) => sum + value, 0)
}

function ratio(part, whole) {
  return Number.isFinite(part) && Number.isFinite(whole) && whole > 0 ? part / whole : undefined
}

function sumOf(totals, fn) {
  return add(...totals.map(fn))
}

function maxOf(totals, fn) {
  const numbers = totals.map(fn).filter(Number.isFinite)
  return numbers.length === 0 ? undefined : Math.max(...numbers)
}

function medianOf(totals, fn) {
  const sorted = totals
    .map(fn)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  if (sorted.length === 0) return undefined
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function capital(text) {
  return text[0].toUpperCase() + text.slice(1)
}
