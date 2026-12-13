import type { Group, Schema, Table } from '#src/schema/index'

import {
  type Point,
  type Positions,
  type Rect,
  Side,
  tableGeometry,
} from './model'

const widthByTable = new WeakMap<Table, number>()

export function getTableWidth(table: Table) {
  const cached = widthByTable.get(table)
  if (cached !== undefined) return cached
  const width = estimateTableWidth(table)
  widthByTable.set(table, width)
  return width
}

function estimateTableWidth(table: Table) {
  const rowWidths = table.fields.map(
    (field) =>
      tableGeometry.rowBaseWidth +
      tableGeometry.rowCharWidth * (field.name.length + field.type.length),
  )
  const headerWidth =
    tableGeometry.headerBaseWidth +
    tableGeometry.headerCharWidth * table.name.length
  const width = Math.max(tableGeometry.minWidth, headerWidth, ...rowWidths)
  return Math.min(tableGeometry.maxWidth, Math.ceil(width / 4) * 4)
}

export function getTableHeight(table: Table) {
  return (
    tableGeometry.headerHeight +
    tableGeometry.rowHeight * Math.max(1, table.fields.length)
  )
}

interface GetTableRectInput {
  table: Table
  position: Point
}

export function getTableRect({ table, position }: GetTableRectInput): Rect {
  return {
    x: position.x,
    y: position.y,
    width: getTableWidth(table),
    height: getTableHeight(table),
  }
}

interface GetTableRectsInput {
  schema: Schema
  positions: Positions
}

export function getTableRects({ schema, positions }: GetTableRectsInput) {
  const rectsByTable = new Map<string, Rect>()
  for (const table of schema.tables) {
    const position = positions.get(table.id)
    if (position === undefined)
      throw new Error(`No position for table ${table.id}`)
    rectsByTable.set(table.id, getTableRect({ table, position }))
  }
  return rectsByTable
}

export function getFieldRowOffset(fieldIndex: number) {
  return (
    tableGeometry.headerHeight + tableGeometry.rowHeight * (fieldIndex + 0.5)
  )
}

interface GetPortInput {
  rect: Rect
  fieldIndex: number
  side: Side
}

export function getPort({ rect, fieldIndex, side }: GetPortInput): Point {
  return {
    x: side === Side.Left ? rect.x : rect.x + rect.width,
    y: rect.y + getFieldRowOffset(fieldIndex),
  }
}

interface GetGroupBoxInput {
  group: Group
  rectsByTable: Map<string, Rect>
}

export function getGroupBox({
  group,
  rectsByTable,
}: GetGroupBoxInput): Rect | undefined {
  const rects = group.tableIds.flatMap(
    (tableId) => rectsByTable.get(tableId) ?? [],
  )
  if (rects.length === 0) return undefined
  const bounds = getBounds(rects)
  return {
    x: bounds.x - tableGeometry.groupPadding,
    y: bounds.y - tableGeometry.groupPadding - tableGeometry.groupHeaderHeight,
    width: bounds.width + 2 * tableGeometry.groupPadding,
    height:
      bounds.height +
      2 * tableGeometry.groupPadding +
      tableGeometry.groupHeaderHeight,
  }
}

export function getBounds(rects: Rect[]): Rect {
  const minX = Math.min(...rects.map((rect) => rect.x))
  const minY = Math.min(...rects.map((rect) => rect.y))
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width))
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function getRectIntersectionArea(a: Rect, b: Rect) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.max(0, width) * Math.max(0, height)
}
