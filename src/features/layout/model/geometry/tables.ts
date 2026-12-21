import type { Schema, Table } from '#src/features/schema/index'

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
      tableGeometry.nameCharWidth * field.name.length +
      tableGeometry.typeCharWidth * field.type.length,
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
