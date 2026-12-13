import { escape } from 'es-toolkit/string'

import {
  getBounds,
  getGroupBox,
  getTableRects,
  type Point,
  type Positions,
  type Rect,
  tableGeometry,
} from '#src/geometry/index'
import type { RoutedEdge } from '#src/routing/index'
import { Cardinality, type Schema, type Table } from '#src/schema/index'

const style = {
  margin: 48,
  edgeColor: '#6b7a8c',
  tableHeaderColor: '#316896',
  tableBorderColor: '#c5ced8',
  groupPalette: [
    '#dfe8f1',
    '#e4f1ed',
    '#f7ede2',
    '#ece4f3',
    '#f3f0d9',
    '#e2eef6',
    '#f6e1e1',
    '#e6ecdf',
  ],
  fontFamily: 'Inter, -apple-system, Segoe UI, Helvetica, Arial, sans-serif',
  monoFamily: 'JetBrains Mono, SFMono-Regular, Menlo, Consolas, monospace',
} as const

interface RenderSvgInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function renderSvg({ schema, positions, edges }: RenderSvgInput) {
  const rectsByTable = getTableRects({ schema, positions })
  const groupBoxes = schema.groups.flatMap((group, index) => {
    const box = getGroupBox({ group, rectsByTable })
    const color =
      group.color ??
      style.groupPalette[index % style.groupPalette.length] ??
      '#e5e7eb'
    return box === undefined ? [] : [{ name: group.name, box, color }]
  })
  const bounds = getBounds([
    ...rectsByTable.values(),
    ...groupBoxes.map(({ box }) => box),
    ...edges.flatMap((edge) =>
      edge.points.map((point) => ({ ...point, width: 0, height: 0 })),
    ),
  ])
  const viewBox = [
    bounds.x - style.margin,
    bounds.y - style.margin,
    bounds.width + 2 * style.margin,
    bounds.height + 2 * style.margin,
  ]
  const cardinalityByRef = new Map(schema.refs.map((ref) => [ref.id, ref]))

  const groupsSvg = groupBoxes.map(({ name, box, color }) =>
    renderGroup({ name, box, color }),
  )
  const tablesSvg = schema.tables.flatMap((table) => {
    const rect = rectsByTable.get(table.id)
    return rect === undefined ? [] : [renderTable({ table, rect })]
  })
  const edgesSvg = edges.flatMap((edge) => {
    const ref = cardinalityByRef.get(edge.refId)
    if (ref === undefined) return []
    return [
      `<polyline points="${formatPoints(edge.points)}" fill="none" stroke="${style.edgeColor}" stroke-width="1.4" marker-start="url(#${getMarkerId(ref.source.cardinality)})" marker-end="url(#${getMarkerId(ref.target.cardinality)})"/>`,
    ]
  })

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(formatNumber).join(' ')}" width="${formatNumber(viewBox[2] ?? 0)}" height="${formatNumber(viewBox[3] ?? 0)}" font-family="${style.fontFamily}">`,
    renderMarkers(),
    `<rect x="${formatNumber(viewBox[0] ?? 0)}" y="${formatNumber(viewBox[1] ?? 0)}" width="100%" height="100%" fill="#fafbfc"/>`,
    ...groupsSvg,
    ...tablesSvg,
    ...edgesSvg,
    '</svg>',
  ].join('\n')
}

function getMarkerId(cardinality: Cardinality) {
  return cardinality === Cardinality.Many ? 'many' : 'one'
}

function renderMarkers() {
  const common = `markerUnits="userSpaceOnUse" markerWidth="24" markerHeight="24" viewBox="-16 -12 24 24" refX="0" refY="0" orient="auto-start-reverse" overflow="visible"`
  return [
    '<defs>',
    `<marker id="many" ${common}><path d="M -13 0 L 0 -7 M -13 0 L 0 0 M -13 0 L 0 7" stroke="${style.edgeColor}" stroke-width="1.4" fill="none"/></marker>`,
    `<marker id="one" ${common}><path d="M -7 -7 L -7 7" stroke="${style.edgeColor}" stroke-width="1.6" fill="none"/></marker>`,
    '</defs>',
  ].join('\n')
}

interface RenderGroupInput {
  name: string
  box: Rect
  color: string
}

function renderGroup({ name, box, color }: RenderGroupInput) {
  return [
    `<g class="group">`,
    `<rect x="${formatNumber(box.x)}" y="${formatNumber(box.y)}" width="${formatNumber(box.width)}" height="${formatNumber(box.height)}" rx="6" fill="${escape(color)}" stroke="#b8c4d0" stroke-width="1"/>`,
    `<path d="M ${formatNumber(box.x)} ${formatNumber(box.y + tableGeometry.groupHeaderHeight - 8)} v -${tableGeometry.groupHeaderHeight - 14} a 6 6 0 0 1 6 -6 h ${formatNumber(box.width - 12)} a 6 6 0 0 1 6 6 v ${tableGeometry.groupHeaderHeight - 14} z" fill="#000" fill-opacity="0.07"/>`,
    `<text x="${formatNumber(box.x + 12)}" y="${formatNumber(box.y + 19)}" font-size="13" font-weight="600" fill="#33475b">${escape(name)}</text>`,
    '</g>',
  ].join('\n')
}

interface RenderTableInput {
  table: Table
  rect: Rect
}

function renderTable({ table, rect }: RenderTableInput) {
  const header = [
    `<rect x="${formatNumber(rect.x)}" y="${formatNumber(rect.y)}" width="${formatNumber(rect.width)}" height="${formatNumber(rect.height)}" rx="4" fill="#ffffff" stroke="${style.tableBorderColor}"/>`,
    `<path d="M ${formatNumber(rect.x)} ${formatNumber(rect.y + tableGeometry.headerHeight)} v -${tableGeometry.headerHeight - 4} a 4 4 0 0 1 4 -4 h ${formatNumber(rect.width - 8)} a 4 4 0 0 1 4 4 v ${tableGeometry.headerHeight - 4} z" fill="${escape(table.headerColor ?? style.tableHeaderColor)}"/>`,
    `<text x="${formatNumber(rect.x + 10)}" y="${formatNumber(rect.y + 21)}" font-size="13" font-weight="600" fill="#ffffff">${escape(table.name)}</text>`,
  ]
  const rows = table.fields.map((field, index) => {
    const top =
      rect.y + tableGeometry.headerHeight + index * tableGeometry.rowHeight
    const baseline = top + tableGeometry.rowHeight / 2 + 4
    const separator =
      index === 0
        ? ''
        : `<line x1="${formatNumber(rect.x)}" x2="${formatNumber(rect.x + rect.width)}" y1="${formatNumber(top)}" y2="${formatNumber(top)}" stroke="#edf0f3"/>`
    return [
      separator,
      `<text x="${formatNumber(rect.x + 10)}" y="${formatNumber(baseline)}" font-size="12" fill="#1f2933"${field.isPrimaryKey ? ' font-weight="700"' : ''}>${escape(field.name)}</text>`,
      `<text x="${formatNumber(rect.x + rect.width - 10)}" y="${formatNumber(baseline)}" font-size="11" fill="#6b7785" text-anchor="end" font-family="${style.monoFamily}">${escape(field.type)}</text>`,
    ].join('')
  })
  return ['<g class="table">', ...header, ...rows, '</g>'].join('\n')
}

function formatPoints(points: Point[]) {
  return points
    .map((point) => `${formatNumber(point.x)},${formatNumber(point.y)}`)
    .join(' ')
}

function formatNumber(value: number) {
  return String(Math.round(value * 10) / 10)
}
