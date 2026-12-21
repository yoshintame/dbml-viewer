import {
  clusterInsets,
  getTableHeight,
  getTableWidth,
  groupInsets,
  type Insets,
  noInsets,
  type Positions,
  tableGeometry,
} from '#src/features/layout/model/geometry/index'
import type { Schema, Table } from '#src/features/schema/index'

export interface TableBlock {
  kind: 'tables'
  id: string
  groupId: string | undefined
  clusterId: string | undefined
  columns: string[][]
  offsetRows: number
}

export interface ContainerBlock {
  kind: 'container'
  id: string
  groupId: string
  macroColumns: Block[][]
  offsetRows: number
}

export type Block = TableBlock | ContainerBlock

export interface BlockLevel {
  macroColumns: Block[][]
}

export interface ColumnsState extends BlockLevel {
  offsetRowsByTable: Map<string, number>
}

export const maxOffsetRows = 24

export const columnSpacing = {
  columnGap: 100,
  macroColumnGap: 120,
  blockGap: 64,
  tableGap: 40,
  innerMacroColumnGap: 64,
  innerBlockGap: 40,
} as const

export interface LevelSpacing {
  macroColumnGap: number
  blockGap: number
}

export const rootSpacing: LevelSpacing = {
  macroColumnGap: columnSpacing.macroColumnGap,
  blockGap: columnSpacing.blockGap,
}

export const innerSpacing: LevelSpacing = {
  macroColumnGap: columnSpacing.innerMacroColumnGap,
  blockGap: columnSpacing.innerBlockGap,
}

interface FrameIds {
  groupId: string | undefined
  clusterId: string | undefined
}

export function getFrameInsets({ groupId, clusterId }: FrameIds): Insets {
  return clusterId === undefined
    ? groupId === undefined
      ? noInsets
      : groupInsets
    : clusterInsets
}

function getBlockInsets(block: Block): Insets {
  return block.kind === 'container' ? groupInsets : getFrameInsets(block)
}

interface RealizeStateInput {
  state: ColumnsState
  tablesById: Map<string, Table>
}

export function realizeState({
  state,
  tablesById,
}: RealizeStateInput): Positions {
  const positions: Positions = new Map()
  const { frameTops } = placeLevel({
    level: state,
    origin: { x: 0, y: 0 },
    spacing: rootSpacing,
    context: { state, tablesById, positions },
  })

  const top = Math.min(...frameTops)
  return new Map(
    [...positions].map(([tableId, point]) => [
      tableId,
      { x: point.x, y: point.y - top },
    ]),
  )
}

interface PlaceContext {
  state: ColumnsState
  tablesById: Map<string, Table>
  positions: Positions
}

interface Origin {
  x: number
  y: number
}

interface PlaceLevelInput {
  level: BlockLevel
  origin: Origin
  spacing: LevelSpacing
  context: PlaceContext
}

function placeLevel({ level, origin, spacing, context }: PlaceLevelInput) {
  const frameTops: number[] = []
  let x = origin.x
  let height = 0

  for (const macroColumn of level.macroColumns) {
    const blockWidths = macroColumn.map((block) =>
      getBlockWidth({ block, tablesById: context.tablesById }),
    )
    const macroWidth = Math.max(0, ...blockWidths)
    let y = origin.y

    macroColumn.forEach((block, blockIndex) => {
      y += block.offsetRows * tableGeometry.rowHeight
      const placed = placeBlock({
        block,
        origin: {
          x: x + Math.round((macroWidth - (blockWidths[blockIndex] ?? 0)) / 2),
          y,
        },
        context,
      })
      frameTops.push(placed.frameTop)
      y += placed.height + spacing.blockGap
    })

    height = Math.max(height, y - spacing.blockGap - origin.y)
    x += macroWidth + spacing.macroColumnGap
  }

  return { frameTops, height }
}

interface PlaceBlockInput {
  block: Block
  origin: Origin
  context: PlaceContext
}

function placeBlock({ block, origin, context }: PlaceBlockInput) {
  const insets = getBlockInsets(block)
  const inner = { x: origin.x + insets.left, y: origin.y + insets.top }

  if (block.kind === 'container') {
    const placed = placeLevel({
      level: block,
      origin: inner,
      spacing: innerSpacing,
      context,
    })
    return {
      frameTop: Math.min(...placed.frameTops) - insets.top,
      height: placed.height + insets.top + insets.bottom,
    }
  }

  let columnX = inner.x
  let contentHeight = 0
  let contentTop = Number.POSITIVE_INFINITY
  for (const column of block.columns) {
    let tableY = inner.y
    for (const tableId of column) {
      const table = getTable({ tablesById: context.tablesById, tableId })
      tableY +=
        (context.state.offsetRowsByTable.get(tableId) ?? 0) *
        tableGeometry.rowHeight
      context.positions.set(tableId, { x: columnX, y: tableY })
      contentTop = Math.min(contentTop, tableY)
      tableY += getTableHeight(table) + columnSpacing.tableGap
    }
    contentHeight = Math.max(
      contentHeight,
      tableY - columnSpacing.tableGap - inner.y,
    )
    columnX +=
      getColumnWidth({ column, tablesById: context.tablesById }) +
      columnSpacing.columnGap
  }

  return {
    frameTop: contentTop - insets.top,
    height: contentHeight + insets.top + insets.bottom,
  }
}

interface GetBlockWidthInput {
  block: Block
  tablesById: Map<string, Table>
}

function getBlockWidth({ block, tablesById }: GetBlockWidthInput): number {
  const insets = getBlockInsets(block)
  const contentWidth =
    block.kind === 'container'
      ? block.macroColumns.reduce(
          (sum, macroColumn) =>
            sum +
            Math.max(
              0,
              ...macroColumn.map((child) =>
                getBlockWidth({ block: child, tablesById }),
              ),
            ),
          0,
        ) +
        Math.max(0, block.macroColumns.length - 1) * innerSpacing.macroColumnGap
      : block.columns.reduce(
          (sum, column) => sum + getColumnWidth({ column, tablesById }),
          0,
        ) +
        Math.max(0, block.columns.length - 1) * columnSpacing.columnGap
  return contentWidth + insets.left + insets.right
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
    macroColumns: cloneMacroColumns(state.macroColumns),
    offsetRowsByTable: new Map(state.offsetRowsByTable),
  }
}

function cloneMacroColumns(macroColumns: Block[][]): Block[][] {
  return macroColumns.map((macroColumn) =>
    macroColumn.map((block) =>
      block.kind === 'container'
        ? { ...block, macroColumns: cloneMacroColumns(block.macroColumns) }
        : { ...block, columns: block.columns.map((column) => [...column]) },
    ),
  )
}

export function getStructureKey(level: BlockLevel): string {
  return level.macroColumns
    .map((macroColumn) =>
      macroColumn
        .map((block) =>
          block.kind === 'container'
            ? `(${getStructureKey(block)})`
            : block.columns.map((column) => column.join(',')).join('|'),
        )
        .join(';'),
    )
    .join('/')
}

export function getAllBlocks(level: BlockLevel): Block[] {
  return level.macroColumns
    .flat()
    .flatMap((block) =>
      block.kind === 'container' ? [block, ...getAllBlocks(block)] : [block],
    )
}

export function getTableBlocks(level: BlockLevel): TableBlock[] {
  return getAllBlocks(level).flatMap((block) =>
    block.kind === 'tables' ? [block] : [],
  )
}

export function getLevels(state: ColumnsState): BlockLevel[] {
  return [
    state,
    ...getAllBlocks(state).flatMap((block) =>
      block.kind === 'container' ? [block] : [],
    ),
  ]
}

export interface BlockSpec {
  id: string
  groupId: string | undefined
  clusterId: string | undefined
  tableIds: string[]
  children: BlockSpec[] | undefined
}

export function getBlocksForSchema(schema: Schema): BlockSpec[] {
  const clusteredIds = new Set(
    schema.clusters.flatMap((cluster) => cluster.tableIds),
  )
  const getClusterSpecs = (groupId: string | undefined): BlockSpec[] =>
    schema.clusters
      .filter((cluster) => cluster.groupId === groupId)
      .map((cluster) => ({
        id: `cluster:${cluster.id}`,
        groupId: undefined,
        clusterId: cluster.id,
        tableIds: cluster.tableIds,
        children: undefined,
      }))
  const getSingletonSpecs = (tableIds: string[]): BlockSpec[] =>
    tableIds
      .filter((tableId) => !clusteredIds.has(tableId))
      .map((tableId) => ({
        id: `table:${tableId}`,
        groupId: undefined,
        clusterId: undefined,
        tableIds: [tableId],
        children: undefined,
      }))

  const groupSpecs = schema.groups
    .filter((group) => group.tableIds.length > 0)
    .map((group): BlockSpec => {
      const clusterSpecs = getClusterSpecs(group.id)
      return {
        id: `group:${group.id}`,
        groupId: group.id,
        clusterId: undefined,
        tableIds: group.tableIds,
        children:
          clusterSpecs.length === 0
            ? undefined
            : [...clusterSpecs, ...getSingletonSpecs(group.tableIds)],
      }
    })
  const ungroupedIds = schema.tables
    .filter((table) => table.groupId === undefined)
    .map((table) => table.id)

  return [
    ...groupSpecs,
    ...getClusterSpecs(undefined),
    ...getSingletonSpecs(ungroupedIds),
  ]
}
