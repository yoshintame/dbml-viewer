import {
  getBlockInsets,
  getTableHeight,
  getTableWidth,
  type Positions,
  tableGeometry,
} from '#src/geometry/index'
import type { Schema, Table } from '#src/schema/index'

export interface Block {
  id: string
  groupId: string | undefined
  columns: string[][]
  offsetRows: number
}

export interface ColumnsState {
  macroColumns: Block[][]
  offsetRowsByTable: Map<string, number>
}

export const columnSpacing = {
  columnGap: 100,
  macroColumnGap: 120,
  blockGap: 64,
  tableGap: 40,
} as const

interface RealizeStateInput {
  state: ColumnsState
  tablesById: Map<string, Table>
}

export function realizeState({
  state,
  tablesById,
}: RealizeStateInput): Positions {
  const positions: Positions = new Map()
  const blockTops: number[] = []
  let x = 0

  for (const macroColumn of state.macroColumns) {
    const blockWidths = macroColumn.map((block) =>
      getBlockWidth({ block, tablesById }),
    )
    const macroWidth = Math.max(0, ...blockWidths)
    let y = 0

    macroColumn.forEach((block, blockIndex) => {
      y += block.offsetRows * tableGeometry.rowHeight
      const insets = getBlockInsets(block.groupId)
      let innerX =
        x +
        insets.left +
        Math.round((macroWidth - (blockWidths[blockIndex] ?? 0)) / 2)
      const innerY = y + insets.top
      let blockContentHeight = 0
      let blockContentTop = Number.POSITIVE_INFINITY

      for (const column of block.columns) {
        const columnWidth = getColumnWidth({ column, tablesById })
        let tableY = innerY
        for (const tableId of column) {
          const table = getTable({ tablesById, tableId })
          tableY +=
            (state.offsetRowsByTable.get(tableId) ?? 0) *
            tableGeometry.rowHeight
          positions.set(tableId, { x: innerX, y: tableY })
          blockContentTop = Math.min(blockContentTop, tableY)
          tableY += getTableHeight(table) + columnSpacing.tableGap
        }
        blockContentHeight = Math.max(
          blockContentHeight,
          tableY - columnSpacing.tableGap - innerY,
        )
        innerX += columnWidth + columnSpacing.columnGap
      }

      blockTops.push(blockContentTop - insets.top)
      y +=
        blockContentHeight + insets.top + insets.bottom + columnSpacing.blockGap
    })

    x += macroWidth + columnSpacing.macroColumnGap
  }

  const top = Math.min(...blockTops)
  return new Map(
    [...positions].map(([tableId, point]) => [
      tableId,
      { x: point.x, y: point.y - top },
    ]),
  )
}

interface GetBlockWidthInput {
  block: Block
  tablesById: Map<string, Table>
}

function getBlockWidth({ block, tablesById }: GetBlockWidthInput) {
  const insets = getBlockInsets(block.groupId)
  const columnsWidth = block.columns.reduce(
    (sum, column) => sum + getColumnWidth({ column, tablesById }),
    0,
  )
  return (
    columnsWidth +
    Math.max(0, block.columns.length - 1) * columnSpacing.columnGap +
    insets.left +
    insets.right
  )
}

interface GetColumnWidthInput {
  column: string[]
  tablesById: Map<string, Table>
}

function getColumnWidth({ column, tablesById }: GetColumnWidthInput) {
  return Math.max(
    0,
    ...column.map((tableId) =>
      getTableWidth(getTable({ tablesById, tableId })),
    ),
  )
}

interface GetTableInput {
  tablesById: Map<string, Table>
  tableId: string
}

function getTable({ tablesById, tableId }: GetTableInput) {
  const table = tablesById.get(tableId)
  if (table === undefined) throw new Error(`Unknown table ${tableId}`)
  return table
}

export function cloneState(state: ColumnsState): ColumnsState {
  return {
    macroColumns: state.macroColumns.map((macroColumn) =>
      macroColumn.map((block) => ({
        ...block,
        columns: block.columns.map((column) => [...column]),
      })),
    ),
    offsetRowsByTable: new Map(state.offsetRowsByTable),
  }
}

export function getStructureKey(state: ColumnsState) {
  return state.macroColumns
    .map((macroColumn) =>
      macroColumn
        .map((block) =>
          block.columns.map((column) => column.join(',')).join('|'),
        )
        .join(';'),
    )
    .join('/')
}

export function getBlocksForSchema(schema: Schema) {
  const groupBlocks = schema.groups
    .filter((group) => group.tableIds.length > 0)
    .map((group) => ({
      id: `group:${group.id}`,
      groupId: group.id,
      tableIds: group.tableIds,
    }))
  const singletonBlocks = schema.tables
    .filter((table) => table.groupId === undefined)
    .map((table) => ({
      id: `table:${table.id}`,
      groupId: undefined,
      tableIds: [table.id],
    }))
  return [...groupBlocks, ...singletonBlocks]
}
