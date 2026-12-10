// The "i" button next to the title of a chart. A click opens a dialog with
// the description of the chart. All charts share one dialog.
import { h } from './dom.js'

const SVG = 'http://www.w3.org/2000/svg'
const ICON = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 11v5M12 8h.01'

let dialog = null

/**
 * @param {string} title - The title of the chart.
 * @param {string[]} info - The description, one string per paragraph.
 * @returns {HTMLElement}
 */
export function infoButton(title, info) {
  const button = h('button', {
    class: 'info-button',
    type: 'button',
    title: 'About this chart',
    'aria-label': 'About ' + title,
    onclick: () => open(title, info)
  })
  button.append(icon())
  return button
}

function open(title, info) {
  if (dialog === null) dialog = create()
  dialog.querySelector('h2').textContent = title
  dialog.querySelector('.info-body').replaceChildren(...info.map((text) => h('p', {}, text)))
  dialog.showModal()
}

function create() {
  const close = h('button', { class: 'pill', type: 'button', onclick: () => el.close() }, 'Close')
  const el = h(
    'dialog',
    { class: 'info-dialog', 'aria-labelledby': 'info-title' },
    h(
      'div',
      { class: 'info-content' },
      h('h2', { id: 'info-title' }),
      h('div', { class: 'info-body' }),
      h('div', { class: 'info-foot' }, close)
    )
  )
  // The content fills the dialog, so a click on the dialog itself is a click
  // on the backdrop
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close()
  })
  document.body.append(el)
  return el
}

function icon() {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'icon')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', ICON)
  svg.append(path)
  return svg
}
