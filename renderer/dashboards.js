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
//   panels     charts: { title, subtitle, info, unit, stack, wide, series }
//              with series [{ name, value(total, ctx) }], or one series per
//              group: { by: 'version' | 'platform' | 'process', value(total, ctx) }.
//              `info` is the text of the info button next to the title, one
//              string per paragraph.
//
// A total is a value of a row in the totals database, added up over the
// groups (see lib/rollup.js). A step is one period of the collector. A step
// that the collector did not write yet adds up the shorter totals in it. A
// value function returns undefined if the total does not have the value.

// Paragraphs that more than one info text has
const LAG =
  'The event loop lag is the time that a task waits after it is due, because the app is busy with other work. While the loop waits, the app does not answer peers.'
const OTHER = 'If there are more than 8 groups, the smallest groups add up to one line, Other.'
const SELECT_DHT = 'If you select a DHT node at the top, only that node counts.'
const SELECT_SWARM = 'If you select a swarm at the top, only that swarm counts.'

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
        info: [
          'The installs that sent at least one sample in the step. An install is one copy of the app on one device, with metrics turned on.',
          'The number goes down when installs close the app, or when their samples do not get to the collector.'
        ],
        unit: 'count',
        wide: true,
        series: [{ name: 'Installs', value: (t) => t.installs }]
      },
      {
        title: 'DHT requests',
        subtitle: 'All DHT nodes of all installs',
        info: [
          'The requests that the DHT nodes of the installs sent to other DHT nodes, added up over all DHT nodes and all installs.',
          'Responses are requests that got an answer. Timeouts are requests that got no answer in time. Many timeouts can mean bad network connections, or DHT nodes that went offline.'
        ],
        unit: 'count',
        series: [
          { name: 'Responses', value: (t) => requests(t, '', 'responses') },
          { name: 'Timeouts', value: (t) => requests(t, '', 'timeouts') }
        ]
      },
      {
        title: 'Event loop lag p99',
        subtitle: 'The p99 of each install, over the installs',
        info: [
          LAG,
          'Each sample has the p99 of the lag since the sample before it. An install counts with its largest p99 in the step.',
          'Typical install is the median of these values over the installs. Worst installs is their p99: only 1 in 100 installs has a larger lag.'
        ],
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
        info: [
          'The requests that the DHT nodes of the installs sent to other DHT nodes. Responses are requests that got an answer. Timeouts are requests that got no answer in time.',
          SELECT_DHT
        ],
        unit: 'count',
        series: [
          { name: 'Responses', value: (t, ctx) => requests(t, ctx.dht, 'responses') },
          { name: 'Timeouts', value: (t, ctx) => requests(t, ctx.dht, 'timeouts') }
        ]
      },
      {
        title: 'Timeout rate',
        subtitle: 'Timeouts per request',
        info: [
          'Timeouts divided by all requests (responses and timeouts) in the step. At 0%, every request got an answer.',
          'The rate does not change with the number of installs, so it is easier to compare over time than the counts.'
        ],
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
        subtitle: 'By the NAT types of the two peers',
        info: [
          'How often the DHT nodes started a connection to a peer. These are attempts: the DHT does not count the hole punches that worked.',
          'Consistent: both peers keep the same public port for each connection. Random: one of the peers uses a new public port for each connection, which makes a hole punch harder. Open: the other peer accepts direct connections, so no hole punch is necessary.',
          SELECT_DHT
        ],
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
        info: [
          'The DHT nodes with each NAT type. Each install counts with its last sample in the step.',
          'Open: not firewalled, other peers can connect directly. Consistent: firewalled, and keeps the same public port for each connection. Random: firewalled, and uses a new public port for each connection. Unknown: firewalled, and the node does not know its public address yet.',
          SELECT_DHT
        ],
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
        info: [
          'The share of the DHT nodes that are firewalled. Other peers cannot connect to a firewalled node directly, so a connection to it needs a hole punch or a relay. Each install counts with its last sample in the step.',
          SELECT_DHT
        ],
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
        info: [
          'The connections that the swarms of the installs opened to other peers, as the client. Attempted counts the tries, opened counts the connections that opened.',
          SELECT_SWARM
        ],
        unit: 'count',
        series: [
          { name: 'Attempted', value: (t, ctx) => connects(t, ctx.swarm, 'client.attempted') },
          { name: 'Opened', value: (t, ctx) => connects(t, ctx.swarm, 'client.opened') }
        ]
      },
      {
        title: 'Success rate',
        subtitle: 'Client connections opened per attempted',
        info: [
          'Opened divided by attempted client connections in the step. A low rate means that many connections failed, for example because a hole punch did not work.',
          'A try and its connection can be in different steps, so with short steps the rate can be a little off.',
          SELECT_SWARM
        ],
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
        info: [
          'The connections that other peers opened to the installs, with the install as the server. There is no count of tries for these connections, so there is no success rate.',
          SELECT_SWARM
        ],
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
        info: [
          LAG,
          'Each sample has the p50 of the lag since the sample before it. An install counts with the median of its p50 values in the step. The p50 shows the lag in normal use.',
          'Typical install is the median of these values over the installs. Worst installs is their p99: only 1 in 100 installs has a larger lag.'
        ],
        unit: 'ms',
        series: [
          { name: 'Typical install', value: (t) => get(t, 'loopLag.p50.p50') },
          { name: 'Worst installs', value: (t) => get(t, 'loopLag.p50.p99') }
        ]
      },
      {
        title: 'Event loop lag p99',
        subtitle: 'The p99 of each install, over the installs',
        info: [
          LAG,
          'Each sample has the p99 of the lag since the sample before it. An install counts with its largest p99 in the step. The p99 shows the long waits, which users can feel.',
          'Typical install is the median of these values over the installs. Worst installs is their p99: only 1 in 100 installs has a larger lag.'
        ],
        unit: 'ms',
        series: [
          { name: 'Typical install', value: (t) => get(t, 'loopLag.p99.p50') },
          { name: 'Worst installs', value: (t) => get(t, 'loopLag.p99.p99') }
        ]
      },
      {
        title: 'Event loop lag p99 by platform',
        subtitle: 'The typical p99 of an install',
        info: [
          'The p99 of the event loop lag of a typical install, with one line for each platform, such as darwin, linux, win32, android or ios. It shows if the app is slower on some platforms.',
          'Each install counts with its largest p99 in the step. A line is the median of these values over the installs of the platform.',
          OTHER
        ],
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
        info: [
          'The installs that sent samples, with one area for each version of the app. After a release, the new version grows and the old versions get smaller.',
          'An install that updates in a step counts in both versions, so the areas can add up to more than all installs.',
          OTHER
        ],
        unit: 'count',
        stack: true,
        wide: true,
        by: 'version',
        value: (t) => t.installs
      },
      {
        title: 'Installs by platform',
        info: [
          'The installs that sent samples, with one area for each platform, such as darwin, linux, win32, android or ios.',
          OTHER
        ],
        unit: 'count',
        stack: true,
        by: 'platform',
        value: (t) => t.installs
      },
      {
        title: 'Installs by process',
        info: [
          'The installs that sent samples, with one area for each process of the app that sends metrics, such as worker.',
          OTHER
        ],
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
