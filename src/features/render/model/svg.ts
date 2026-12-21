import {
  edgeDrawing,
  getClusterBoxes,
  getDiagramBounds,
  getGroupBoxes,
  getJunctions,
  getTableRects,
  type Positions,
  type Rect,
  type RoutedEdge,
  Side,
  tableGeometry,
} from '#src/features/layout/index'
import {
  Cardinality,
  type ForeignKeyTarget,
  getFieldKey,
  getForeignKeyTargetsByField,
  type Group,
  type Schema,
  type Table,
} from '#src/features/schema/index'

import { type Bracket, getBrackets } from './brackets'
import { getBridges } from './bridges'
import {
  DetailKind,
  type ElementDetails,
  getDetailAttributes,
  getDetailsTitle,
  getFieldFlags,
} from './details'
import { escapeXmlAttribute, escapeXmlText } from './escape'
import { formatNumber } from './format'
import { getRoundedPath } from './path'
import { fitLabelText, fitRowText, textLayout } from './text-fit'

const style = {
  margin: 48,
  edgeColor: '#6b7a8c',
  edgeCornerRadius: edgeDrawing.cornerRadius,
  hopRadius: edgeDrawing.hopRadius,
  junctionRadius: edgeDrawing.junctionRadius,
  markerLength: edgeDrawing.markerLength,
  bracketInset: 4,
  bracketTick: 3,
  tableHeaderColor: '#316896',
  tableBorderColor: '#c5ced8',
  clusterStrokeColor: '#9aa5b1',
  clusterTextColor: '#7b8794',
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
  noteMarkerSize: 7,
} as const

interface RenderSvgInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function renderSvg({ schema, positions, edges }: RenderSvgInput) {
  const rectsByTable = getTableRects({ schema, positions })
  const groupBoxes = getGroupBoxes({ schema, rectsByTable })
  const clusterBoxes = getClusterBoxes({ schema, rectsByTable })
  const bounds = getDiagramBounds({
    rects: [...rectsByTable.values()],
    frames: [...groupBoxes, ...clusterBoxes].map(({ box }) => box),
    edges,
  })
  const viewBox = [
    bounds.x - style.margin,
    bounds.y - style.margin,
    bounds.width + 2 * style.margin,
    bounds.height + 2 * style.margin,
  ]
  const cardinalityByRef = new Map(schema.refs.map((ref) => [ref.id, ref]))
  const foreignKeyTargetsByField = getForeignKeyTargetsByField(schema)

  const groupsSvg = groupBoxes.map(({ group, box }) =>
    renderGroup({
      group,
      box,
      color:
        group.color ??
        style.groupPalette[
          schema.groups.indexOf(group) % style.groupPalette.length
        ] ??
        '#e5e7eb',
    }),
  )
  const clustersSvg = clusterBoxes.map(({ cluster, box }) =>
    renderCluster({ name: cluster.name, box }),
  )
  const tablesSvg = schema.tables.flatMap((table) => {
    const rect = rectsByTable.get(table.id)
    return rect === undefined
      ? []
      : [renderTable({ table, rect, foreignKeyTargetsByField })]
  })
  const hopsByEdge = getBridges({
    schema,
    edges,
    hopRadius: style.hopRadius,
    clearance: style.edgeCornerRadius + 2 * style.hopRadius,
    bendRadius: style.edgeCornerRadius,
  })
  const edgesSvg = edges.flatMap((edge, index) => {
    const ref = cardinalityByRef.get(edge.refId)
    if (ref === undefined) return []
    const path = getRoundedPath({
      points: edge.points,
      radius: style.edgeCornerRadius,
      hopsBySegment: hopsByEdge[index] ?? new Map(),
      hopRadius: style.hopRadius,
    })
    return [
      `<path d="${path}" fill="none" stroke="${style.edgeColor}" stroke-width="1.4" marker-start="url(#${getMarkerId(ref.source.cardinality)})" marker-end="url(#${getMarkerId(ref.target.cardinality)})"/>`,
    ]
  })
  const bracketsSvg = getBrackets({ schema, edges, rectsByTable }).map(
    (bracket) => renderBracket(bracket),
  )
  const junctionsSvg = getJunctions({ schema, edges }).map(
    ({ x, y }) =>
      `<circle class="junction" cx="${formatNumber(x)}" cy="${formatNumber(y)}" r="${style.junctionRadius}" fill="${style.edgeColor}"/>`,
  )

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(formatNumber).join(' ')}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" style="background: #fafbfc" font-family="${style.fontFamily}">`,
    renderMarkers(),
    `<rect x="${formatNumber(viewBox[0] ?? 0)}" y="${formatNumber(viewBox[1] ?? 0)}" width="100%" height="100%" fill="#fafbfc"/>`,
    ...groupsSvg,
    ...clustersSvg,
    ...tablesSvg,
    ...bracketsSvg,
    ...edgesSvg,
    ...junctionsSvg,
    '</svg>',
  ].join('\n')
}

function renderBracket({ side, x, top, bottom, anchor, members }: Bracket) {
  const inward = side === Side.Left ? 1 : -1
  const spine = x + inward * style.bracketInset
  const path = [
    `M ${formatNumber(spine)} ${formatNumber(top)} V ${formatNumber(bottom)}`,
    ...members.map(
      (y) =>
        `M ${formatNumber(spine)} ${formatNumber(y)} h ${formatNumber(inward * style.bracketTick)}`,
    ),
    `M ${formatNumber(spine)} ${formatNumber(anchor)} H ${formatNumber(x)}`,
  ].join(' ')
  return `<path class="composite-bracket" d="${path}" fill="none" stroke="${style.edgeColor}" stroke-width="1.4"/>`
}

function getMarkerId(cardinality: Cardinality) {
  return cardinality === Cardinality.Many ? 'many' : 'one'
}

function renderMarkers() {
  const common = `markerUnits="userSpaceOnUse" markerWidth="24" markerHeight="24" viewBox="-16 -12 24 24" refX="0" refY="0" orient="auto-start-reverse" overflow="visible"`
  return [
    '<defs>',
    `<marker id="many" ${common}><path d="M -${style.markerLength} 0 L 0 -7 M -${style.markerLength} 0 L 0 0 M -${style.markerLength} 0 L 0 7" stroke="${style.edgeColor}" stroke-width="1.4" fill="none"/></marker>`,
    `<marker id="one" ${common}><path d="M -7 -7 L -7 7" stroke="${style.edgeColor}" stroke-width="1.6" fill="none"/></marker>`,
    '</defs>',
  ].join('\n')
}

interface RenderGroupInput {
  group: Group
  box: Rect
  color: string
}

function renderGroup({ group, box, color }: RenderGroupInput) {
  const label = renderDetailsGroup({
    className: 'group-label',
    details: {
      kind: DetailKind.Group,
      group: group.id,
      name: group.name,
      flags: [],
      note: group.note,
    },
    content: [
      `<path d="M ${formatNumber(box.x)} ${formatNumber(box.y + tableGeometry.groupHeaderHeight - 8)} v -${tableGeometry.groupHeaderHeight - 14} a 6 6 0 0 1 6 -6 h ${formatNumber(box.width - 12)} a 6 6 0 0 1 6 6 v ${tableGeometry.groupHeaderHeight - 14} z" fill="#000" fill-opacity="0.07"/>`,
      `<text x="${formatNumber(box.x + textLayout.groupInset)}" y="${formatNumber(box.y + 19)}" font-size="13" font-weight="600" fill="#33475b">${escapeXmlText(
        fitLabelText({
          text: group.name,
          maxWidth: box.width - 2 * textLayout.groupInset,
          charWidth: tableGeometry.headerCharWidth,
        }),
      )}</text>`,
      ...(group.note === undefined
        ? []
        : [
            renderNoteMarker({
              right: box.x + box.width - 4,
              top: box.y + 4,
              fill: '#33475b',
              opacity: 0.35,
            }),
          ]),
    ],
  })
  return [
    `<g class="group">`,
    `<rect x="${formatNumber(box.x)}" y="${formatNumber(box.y)}" width="${formatNumber(box.width)}" height="${formatNumber(box.height)}" rx="6" fill="${escapeXmlAttribute(color)}" stroke="#b8c4d0" stroke-width="1"/>`,
    label,
    '</g>',
  ].join('\n')
}

interface RenderClusterInput {
  name: string
  box: Rect
}

function renderCluster({ name, box }: RenderClusterInput) {
  const label = `auto: ${name}`
  const fittedLabel = fitLabelText({
    text: label,
    maxWidth: box.width - 2 * textLayout.clusterInset,
    charWidth: tableGeometry.nameCharWidth,
  })
  return [
    `<g class="cluster">`,
    ...(fittedLabel === label
      ? []
      : [`<title>${escapeXmlText(label)}</title>`]),
    `<rect x="${formatNumber(box.x)}" y="${formatNumber(box.y)}" width="${formatNumber(box.width)}" height="${formatNumber(box.height)}" rx="8" fill="#ffffff" fill-opacity="0.35" stroke="${style.clusterStrokeColor}" stroke-width="1" stroke-dasharray="6 4"/>`,
    `<text x="${formatNumber(box.x + textLayout.clusterInset)}" y="${formatNumber(box.y + 16)}" font-size="11" font-style="italic" fill="${style.clusterTextColor}">${escapeXmlText(fittedLabel)}</text>`,
    '</g>',
  ].join('\n')
}

interface RenderTableInput {
  table: Table
  rect: Rect
  foreignKeyTargetsByField: Map<string, ForeignKeyTarget[]>
}

function renderTable({
  table,
  rect,
  foreignKeyTargetsByField,
}: RenderTableInput) {
  const headerColor = table.headerColor ?? style.tableHeaderColor
  const header = renderDetailsGroup({
    className: 'table-header',
    details: {
      kind: DetailKind.Table,
      table: table.id,
      name: table.name,
      flags: [],
      note: table.note,
    },
    content: [
      `<path d="M ${formatNumber(rect.x)} ${formatNumber(rect.y + tableGeometry.headerHeight)} v -${tableGeometry.headerHeight - 4} a 4 4 0 0 1 4 -4 h ${formatNumber(rect.width - 8)} a 4 4 0 0 1 4 4 v ${tableGeometry.headerHeight - 4} z" fill="${escapeXmlAttribute(headerColor)}"/>`,
      `<text x="${formatNumber(rect.x + textLayout.tableInset)}" y="${formatNumber(rect.y + 21)}" font-size="13" font-weight="600" fill="#ffffff">${escapeXmlText(
        fitLabelText({
          text: table.name,
          maxWidth: rect.width - 2 * textLayout.tableInset,
          charWidth: tableGeometry.headerCharWidth,
        }),
      )}</text>`,
      ...(table.note === undefined
        ? []
        : [
            renderNoteMarker({
              right: rect.x + rect.width - 3,
              top: rect.y + 3,
              fill: '#ffffff',
              opacity: 0.75,
            }),
          ]),
    ],
  })
  const rows = table.fields.map((field, index) => {
    const top =
      rect.y + tableGeometry.headerHeight + index * tableGeometry.rowHeight
    const baseline = top + tableGeometry.rowHeight / 2 + 4
    const flags = getFieldFlags({
      field,
      foreignKeyTargets:
        foreignKeyTargetsByField.get(
          getFieldKey({ tableId: table.id, fieldIndex: index }),
        ) ?? [],
    })
    const fitted = fitRowText({
      name: field.name,
      type: field.type,
      width: rect.width,
    })
    const separator =
      index === 0
        ? ''
        : `<line x1="${formatNumber(rect.x)}" x2="${formatNumber(rect.x + rect.width)}" y1="${formatNumber(top)}" y2="${formatNumber(top)}" stroke="#edf0f3"/>`
    return renderDetailsGroup({
      className: 'field',
      details: {
        kind: DetailKind.Field,
        table: table.id,
        name: field.name,
        type: field.type,
        flags,
        note: field.note,
      },
      content: [
        `<rect class="row" x="${formatNumber(rect.x)}" y="${formatNumber(top)}" width="${formatNumber(rect.width)}" height="${tableGeometry.rowHeight}" fill="#ffffff" fill-opacity="0"/>`,
        [
          separator,
          `<text x="${formatNumber(rect.x + textLayout.tableInset)}" y="${formatNumber(baseline)}" font-size="12" fill="#1f2933"${field.isPrimaryKey ? ' font-weight="700"' : ''}>${escapeXmlText(fitted.name)}</text>`,
          `<text x="${formatNumber(rect.x + rect.width - textLayout.tableInset)}" y="${formatNumber(baseline)}" font-size="11" fill="#6b7785" text-anchor="end" font-family="${style.monoFamily}">${escapeXmlText(fitted.type)}</text>`,
        ].join(''),
        ...(field.note === undefined
          ? []
          : [
              renderNoteMarker({
                right: rect.x + rect.width - 1,
                top: top + 1,
                fill: headerColor,
                opacity: 0.55,
              }),
            ]),
      ],
    })
  })
  return [
    '<g class="table">',
    `<rect x="${formatNumber(rect.x)}" y="${formatNumber(rect.y)}" width="${formatNumber(rect.width)}" height="${formatNumber(rect.height)}" rx="4" fill="#ffffff" stroke="${style.tableBorderColor}"/>`,
    header,
    ...rows,
    '</g>',
  ].join('\n')
}

interface RenderDetailsGroupInput {
  className: string
  details: ElementDetails
  content: string[]
}

function renderDetailsGroup({
  className,
  details,
  content,
}: RenderDetailsGroupInput) {
  const attributes = getDetailAttributes(details).map(
    ({ attribute, value }) => ` ${attribute}="${escapeXmlAttribute(value)}"`,
  )
  return [
    `<g class="${className}"${attributes.join('')}>`,
    `<title>${escapeXmlText(getDetailsTitle(details))}</title>`,
    ...content,
    '</g>',
  ].join('\n')
}

interface RenderNoteMarkerInput {
  right: number
  top: number
  fill: string
  opacity: number
}

function renderNoteMarker({
  right,
  top,
  fill,
  opacity,
}: RenderNoteMarkerInput) {
  return `<path class="note-marker" d="M ${formatNumber(right - style.noteMarkerSize)} ${formatNumber(top)} h ${style.noteMarkerSize} v ${style.noteMarkerSize} z" fill="${escapeXmlAttribute(fill)}" fill-opacity="${opacity}"/>`
}
