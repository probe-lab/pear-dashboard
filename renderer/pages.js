// The pages of the side bar, in sections. A page has an id (its URL is
// #/<id>), a title, an icon from ICONS, and render(el, page), which returns
// { refresh(), update(params)?, destroy() }. app.js calls refresh() when the
// totals changed and once a minute, update() when only the settings in the
// URL changed (without it, the page renders again), and destroy() when it
// goes.
import { renderBrowser } from './browser-view.js'
import { renderDashboard } from './dashboard-view.js'
import { DASHBOARDS } from './dashboards.js'
import { renderInstalls } from './installs-view.js'
import { renderSetup } from './setup-view.js'

const DASHBOARD_ICONS = {
  overview: 'grid',
  dht: 'globe',
  swarms: 'link',
  runtime: 'gauge',
  fleet: 'layers'
}

export const SECTIONS = [
  {
    title: 'Dashboards',
    pages: DASHBOARDS.map((dashboard) => ({
      id: dashboard.id,
      title: dashboard.title,
      icon: DASHBOARD_ICONS[dashboard.id] || 'chart',
      render: (el, page) => renderDashboard(dashboard, el, page)
    }))
  },
  {
    title: 'Data',
    pages: [
      { id: 'installs', title: 'Installs', icon: 'monitor', render: renderInstalls },
      { id: 'database', title: 'Database', icon: 'database', render: renderBrowser }
    ]
  },
  {
    title: 'Settings',
    pages: [{ id: 'setup', title: 'Setup', icon: 'sliders', render: renderSetup }]
  }
]

export const PAGES = new Map(SECTIONS.flatMap(({ pages }) => pages).map((page) => [page.id, page]))

// Paths of 24 x 24 icons, drawn with a stroke
export const ICONS = {
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  globe:
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-6',
  layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  chart: 'M4 20V4M4 20h16M8 16l4-5 3 3 5-6',
  database:
    'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  monitor: 'M4 5h16v11H4zM9 20h6M12 16v4',
  sliders: 'M4 7h16M4 17h16M15 4v6M9 14v6'
}
