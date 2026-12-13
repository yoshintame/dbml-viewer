import { escape } from 'es-toolkit/string'

export interface ComparisonPanel {
  label: string
  svgFile: string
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
      ({ label, svgFile }) => `<section class="panel">
  <h2>${escape(label)} <a href="${escape(svgFile)}" target="_blank">open full size</a></h2>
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
.frame { height: 70vh; overflow: auto; border: 1px solid #e2e6ea; border-radius: 4px; }
.frame img { width: 100%; height: auto; display: block; }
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

export interface MetricsRow {
  schema: string
  variant: string
  label: string
  cells: string[]
}

interface RenderMetricsPageInput {
  title: string
  columns: string[]
  rows: MetricsRow[]
  notes: string[]
}

export function renderMetricsPage({
  title,
  columns,
  rows,
  notes,
}: RenderMetricsPageInput) {
  const header = ['schema', 'variant', 'label', ...columns]
    .map((column) => `<th>${escape(column)}</th>`)
    .join('')
  const body = rows
    .map(
      (row) =>
        `<tr>${[row.schema, row.variant, row.label, ...row.cells].map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`,
    )
    .join('\n')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
body { font-family: -apple-system, Segoe UI, Helvetica, Arial, sans-serif; margin: 24px; color: #1f2933; }
table { border-collapse: collapse; font-size: 13px; }
th, td { border: 1px solid #d5dbe1; padding: 4px 8px; text-align: right; }
th:nth-child(-n+3), td:nth-child(-n+3) { text-align: left; }
tr:nth-child(even) td { background: #f6f8fa; }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
${notes.map((note) => `<p>${escape(note)}</p>`).join('\n')}
<table>
<thead><tr>${header}</tr></thead>
<tbody>
${body}
</tbody>
</table>
</body>
</html>
`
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
