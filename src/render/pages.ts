import { escape } from 'es-toolkit/string'

export interface ComparisonPanel {
  label: string
  svgFile: string
  viewFile: string
}

interface RenderComparisonPageInput {
  schemaName: string
  panels: ComparisonPanel[]
}

export function renderComparisonPage({
  schemaName,
  panels,
}: RenderComparisonPageInput) {
  const panelsHtml = panels
    .map(
      ({ label, svgFile, viewFile }) => `<section class="panel">
  <h2>${escape(label)} <a href="${escape(viewFile)}" target="_blank">full view</a></h2>
  <div class="frame"><img src="${escape(svgFile)}" alt="Variant ${escape(label)}"></div>
</section>`,
    )
    .join('\n')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(schemaName)}: blind comparison</title>
<style>
body { margin: 0; font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; background: #eef1f4; color: #1f2933; }
header { padding: 16px 24px; }
main { display: grid; grid-template-columns: repeat(auto-fit, minmax(640px, 1fr)); gap: 16px; padding: 0 24px 24px; }
.panel { background: #fff; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,.12); padding: 12px; }
.panel h2 { margin: 0 0 8px; font-size: 20px; display: flex; gap: 12px; align-items: baseline; }
.panel h2 a { font-size: 12px; font-weight: 400; color: #316896; }
.frame { height: 70vh; border: 1px solid #e2e6ea; border-radius: 4px; background: #fafbfc; }
.frame img { width: 100%; height: 100%; object-fit: contain; display: block; }
</style>
</head>
<body>
<header><h1>${escape(schemaName)}</h1><p>Variants are shown in a shuffled order. The key is in a separate file.</p></header>
<main>
${panelsHtml}
</main>
</body>
</html>
`
}

interface RenderVariantPageInput {
  schemaName: string
  label: string
  svg: string
}

export function renderVariantPage({
  schemaName,
  label,
  svg,
}: RenderVariantPageInput) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(schemaName)}: ${escape(label)}</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: #fafbfc; font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; }
#stage { position: fixed; inset: 0; cursor: grab; touch-action: none; }
#stage:active { cursor: grabbing; }
#stage svg { display: block; user-select: none; }
.hint { position: fixed; left: 12px; bottom: 12px; padding: 6px 10px; border-radius: 6px; background: rgba(255,255,255,.9); box-shadow: 0 1px 3px rgba(0,0,0,.15); font-size: 12px; color: #33475b; }
</style>
</head>
<body>
<div id="stage">
${svg}
</div>
<div class="hint"><strong>${escape(label)}</strong> · scroll to zoom, drag to pan, double-click to fit · <a href="index.html">back</a></div>
<script>
const svg = document.querySelector('#stage svg')
const initial = svg.getAttribute('viewBox').split(' ').map(Number)
let box = [...initial]
let grabbed
const apply = () => svg.setAttribute('viewBox', box.join(' '))
const toDiagram = (event) =>
  new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse())
svg.addEventListener('wheel', (event) => {
  event.preventDefault()
  const factor = Math.exp(event.deltaY * 0.0015)
  const anchor = toDiagram(event)
  box = [anchor.x - (anchor.x - box[0]) * factor, anchor.y - (anchor.y - box[1]) * factor, box[2] * factor, box[3] * factor]
  apply()
}, { passive: false })
svg.addEventListener('pointerdown', (event) => {
  grabbed = toDiagram(event)
  svg.setPointerCapture(event.pointerId)
})
svg.addEventListener('pointermove', (event) => {
  if (grabbed === undefined) return
  if (event.buttons === 0) { grabbed = undefined; return }
  const current = toDiagram(event)
  box = [box[0] - (current.x - grabbed.x), box[1] - (current.y - grabbed.y), box[2], box[3]]
  apply()
})
const release = () => { grabbed = undefined }
svg.addEventListener('pointerup', release)
svg.addEventListener('pointercancel', release)
svg.addEventListener('lostpointercapture', release)
svg.addEventListener('dblclick', () => { box = [...initial]; apply() })
</script>
</body>
</html>
`
}

export interface PageTable {
  title: string
  columns: string[]
  rows: string[][]
}

interface RenderMetricsPageInput {
  title: string
  notes: string[]
  tables: PageTable[]
}

export function renderMetricsPage({
  title,
  notes,
  tables,
}: RenderMetricsPageInput) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
body { font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; margin: 24px; color: #1f2933; }
table { border-collapse: collapse; font-size: 13px; }
th, td { border: 1px solid #d5dbe1; padding: 4px 8px; text-align: right; }
th:nth-child(-n+2), td:nth-child(-n+2) { text-align: left; }
tr:nth-child(even) td { background: #f6f8fa; }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
${notes.map((note) => `<p>${escape(note)}</p>`).join('\n')}
${tables.map((table) => renderHtmlTable(table)).join('\n')}
</body>
</html>
`
}

function renderHtmlTable({ title, columns, rows }: PageTable) {
  const header = columns.map((column) => `<th>${escape(column)}</th>`).join('')
  const body = rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`,
    )
    .join('\n')
  return `<h2>${escape(title)}</h2>
<table>
<thead><tr>${header}</tr></thead>
<tbody>
${body}
</tbody>
</table>`
}

interface RenderMarkdownTableInput {
  columns: string[]
  rows: string[][]
}

export function renderMarkdownTable({
  columns,
  rows,
}: RenderMarkdownTableInput) {
  return [
    `| ${columns.join(' | ')} |`,
    `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n')
}

interface IndexEntry {
  name: string
  tables: number
  refs: number
}

interface RenderIndexPageInput {
  entries: IndexEntry[]
}

export function renderIndexPage({ entries }: RenderIndexPageInput) {
  const items = entries
    .map(
      ({ name, tables, refs }) =>
        `<li><a href="${escape(encodeURIComponent(name))}/index.html">${escape(name)}</a> (${tables} tables, ${refs} refs)</li>`,
    )
    .join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Blind layout comparison</title>
<style>
body { font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; margin: 24px; color: #1f2933; max-width: 760px; }
</style>
</head>
<body>
<h1>Blind layout comparison</h1>
<p>Each schema page shows the same schema laid out by every variant. Variants are labelled A, B, C... in a seeded shuffled order per schema.</p>
<ul>
${items}
</ul>
<p><a href="metrics.html">metrics.html</a> (also metrics.md and metrics.json) lists the metrics per schema and label; it does not say which label is which variant.</p>
<p>The mapping from label to variant, with runtimes and notes, is only in keys.md and keys/&lt;schema&gt;.json. Open them after judging.</p>
</body>
</html>
`
}
