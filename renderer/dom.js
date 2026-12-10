// Makes an element: h('button', { class: 'pill', onclick }, 'Text', child).
// Text is always set as text, never as HTML: names and values come from the
// network.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)

  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value)
    else if (name === 'class') el.className = value
    else if (name === 'dataset') Object.assign(el.dataset, value)
    else el.setAttribute(name, value === true ? '' : value)
  }

  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue
    el.append(child instanceof Node ? child : String(child))
  }

  return el
}
