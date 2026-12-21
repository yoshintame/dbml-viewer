import type { Positions, RoutedEdge } from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

import { dataAttributes, DetailKind, flagAttributeSeparator } from './details'
import { escapeXmlAttribute, escapeXmlText } from './escape'
import { renderSvg } from './svg'

interface RenderSchemaPageInput {
  title: string
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function renderSchemaPage({
  title,
  schema,
  positions,
  edges,
}: RenderSchemaPageInput) {
  return renderViewerPage({
    title,
    svg: renderSvg({ schema, positions, edges }),
    label: title,
  })
}

interface ViewerPageSlots {
  styles: string[]
  scripts: string[]
  markup: string
}

interface RenderViewerPageInput {
  title: string
  svg: string
  label: string
  backHref?: string
  slots?: Partial<ViewerPageSlots>
}

export function renderViewerPage({
  title,
  svg,
  label,
  backHref,
  slots = {},
}: RenderViewerPageInput) {
  const { styles = [], scripts = [], markup = '' } = slots
  const backLink =
    backHref === undefined
      ? ''
      : ` · <a href="${escapeXmlAttribute(backHref)}">back</a>`
  const stylesheets = styles
    .map(
      (href) => `<link rel="stylesheet" href="${escapeXmlAttribute(href)}">\n`,
    )
    .join('')
  const moduleScripts = scripts
    .map(
      (src) =>
        `<script type="module" src="${escapeXmlAttribute(src)}"></script>\n`,
    )
    .join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeXmlText(title)}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: #fafbfc; font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; }
#stage { position: fixed; inset: 0; cursor: grab; touch-action: none; }
#stage:active { cursor: grabbing; }
#stage svg { display: block; user-select: none; }
#stage .field:hover > .row { fill: #316896; fill-opacity: 0.06; }
.hint { position: fixed; left: 12px; bottom: 12px; padding: 6px 10px; border-radius: 6px; background: rgba(255,255,255,.9); box-shadow: 0 1px 3px rgba(0,0,0,.15); font-size: 12px; color: #33475b; }
#tooltip { position: fixed; left: 0; top: 0; z-index: 10; box-sizing: border-box; max-width: min(380px, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow: hidden; padding: 8px 10px; border: 1px solid #d5dbe1; border-radius: 6px; background: #ffffff; box-shadow: 0 4px 14px rgba(15,23,42,.14); color: #1f2933; font-size: 12px; line-height: 1.4; pointer-events: none; }
#tooltip[hidden] { display: none; }
#tooltip .tip-kind { color: #7b8794; font-size: 10px; letter-spacing: .04em; text-transform: uppercase; }
#tooltip .tip-head { display: flex; gap: 8px; align-items: baseline; overflow-wrap: anywhere; }
#tooltip .tip-name { font-weight: 600; }
#tooltip .tip-type, #tooltip .tip-flag { font-family: JetBrains Mono, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: #6b7785; }
#tooltip .tip-flags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
#tooltip .tip-flag { padding: 1px 6px; border-radius: 4px; background: #eef2f6; color: #33475b; overflow-wrap: anywhere; }
#tooltip .tip-note { margin-top: 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
${stylesheets}</head>
<body>
<div id="stage">
${svg}
</div>
<div id="tooltip" role="tooltip" hidden></div>
<div class="hint"><strong>${escapeXmlText(label)}</strong> · ${viewerInstructions}${backLink}</div>
<script>
${viewerScript}
</script>
${markup}${moduleScripts}</body>
</html>
`
}

const viewerInstructions =
  'hover a table, field or group for details · scroll to zoom, drag to pan, double-click to fit'

const viewerScript = String.raw`const svg = document.querySelector('#stage svg')
const tooltip = document.getElementById('tooltip')
const initial = svg.getAttribute('viewBox').split(' ').map(Number)
let box = [...initial]
let grabbed
let hovered
const apply = () => svg.setAttribute('viewBox', box.join(' '))
const toDiagram = (event) =>
  new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse())
for (const title of svg.querySelectorAll('[${dataAttributes.kind}] > title')) title.remove()
const appendText = (parent, className, text) => {
  const element = document.createElement('div')
  element.className = className
  element.textContent = text
  parent.append(element)
  return element
}
const fillTooltip = (target) => {
  const kind = target.getAttribute('${dataAttributes.kind}')
  const type = target.getAttribute('${dataAttributes.type}')
  const flags = target.getAttribute('${dataAttributes.flags}')
  const note = target.getAttribute('${dataAttributes.note}')
  tooltip.replaceChildren()
  appendText(tooltip, 'tip-kind', kind === '${DetailKind.Field}' ? target.getAttribute('${dataAttributes.table}') : kind)
  const head = appendText(tooltip, 'tip-head', '')
  const name = document.createElement('span')
  name.className = 'tip-name'
  name.textContent = target.getAttribute('${dataAttributes.name}')
  head.append(name)
  if (type !== null) {
    const typeElement = document.createElement('span')
    typeElement.className = 'tip-type'
    typeElement.textContent = type
    head.append(typeElement)
  }
  if (flags !== null) {
    const list = appendText(tooltip, 'tip-flags', '')
    for (const flag of flags.split('${toScriptText(flagAttributeSeparator)}')) {
      const flagElement = document.createElement('span')
      flagElement.className = 'tip-flag'
      flagElement.textContent = flag
      list.append(flagElement)
    }
  }
  if (note !== null) appendText(tooltip, 'tip-note', note)
}
const placeTooltip = (event) => {
  const gap = 14
  const edge = 8
  const { width, height } = tooltip.getBoundingClientRect()
  const right = event.clientX + gap + width <= window.innerWidth - edge
  const below = event.clientY + gap + height <= window.innerHeight - edge
  const x = right ? event.clientX + gap : Math.max(edge, event.clientX - gap - width)
  const y = below ? event.clientY + gap : Math.max(edge, event.clientY - gap - height)
  tooltip.style.transform = 'translate(' + Math.round(x) + 'px, ' + Math.round(y) + 'px)'
}
const hideTooltip = () => {
  hovered = undefined
  tooltip.hidden = true
}
const updateTooltip = (event) => {
  if (grabbed !== undefined) return hideTooltip()
  const element = document.elementFromPoint(event.clientX, event.clientY)
  const target = element === null ? null : element.closest('[${dataAttributes.kind}]')
  if (target === null || !svg.contains(target)) return hideTooltip()
  if (target !== hovered) {
    hovered = target
    fillTooltip(target)
    tooltip.hidden = false
  }
  placeTooltip(event)
}
svg.addEventListener('wheel', (event) => {
  event.preventDefault()
  const factor = Math.exp(event.deltaY * 0.0015)
  const anchor = toDiagram(event)
  box = [anchor.x - (anchor.x - box[0]) * factor, anchor.y - (anchor.y - box[1]) * factor, box[2] * factor, box[3] * factor]
  apply()
  updateTooltip(event)
}, { passive: false })
svg.addEventListener('pointerdown', (event) => {
  grabbed = toDiagram(event)
  svg.setPointerCapture(event.pointerId)
  hideTooltip()
})
svg.addEventListener('pointermove', (event) => {
  if (grabbed !== undefined && event.buttons === 0) grabbed = undefined
  if (grabbed === undefined) return updateTooltip(event)
  const current = toDiagram(event)
  box = [box[0] - (current.x - grabbed.x), box[1] - (current.y - grabbed.y), box[2], box[3]]
  apply()
})
const release = () => { grabbed = undefined }
svg.addEventListener('pointerup', (event) => {
  release()
  updateTooltip(event)
})
svg.addEventListener('pointercancel', release)
svg.addEventListener('lostpointercapture', release)
svg.addEventListener('pointerleave', hideTooltip)
svg.addEventListener('dblclick', () => { box = [...initial]; apply() })`

function toScriptText(value: string) {
  return JSON.stringify(value).slice(1, -1)
}
