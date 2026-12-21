import { match } from 'ts-pattern'

import {
  getTableHeight,
  getTableWidth,
  groupInsets,
  type Point,
  type Positions,
  tableGeometry,
} from '#src/features/layout/model/geometry/index'
import type { Schema, Table } from '#src/features/schema/index'

import {
  type Block,
  type BlockSpec,
  columnSpacing,
  type ColumnsState,
  getBlocksForSchema,
  getFrameInsets,
  innerSpacing,
  type LevelSpacing,
  maxOffsetRows,
  rootSpacing,
} from './state'

export enum OffsetReading {
  Exact = 'exact',
  WholeRows = 'whole-rows',
}

interface PlacedTable {
  id: string
  x: number
  y: number
  width: number
  height: number
}

interface PlacedBlock {
  block: Block
  left: number
  right: number
  top: number
  bottom: number
}

interface ReadContext {
  tablesById: Map<string, Table>
  positions: Positions
  offsetRowsByTable: Map<string, number>
  offsetReading: OffsetReading
}

interface GetStateFromPositionsInput {
  schema: Schema
  positions: Positions
  offsetReading?: OffsetReading
}

export function getStateFromPositions({
  schema,
  positions,
  offsetReading = OffsetReading.Exact,
}: GetStateFromPositionsInput): ColumnsState {
  const context: ReadContext = {
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
    positions,
    offsetRowsByTable: new Map(),
    offsetReading,
  }
  const placed = getBlocksForSchema(schema).flatMap(
    (spec) => readBlock({ spec, context }) ?? [],
  )
  return {
    macroColumns: arrangeIntoMacroColumns({
      placed,
      spacing: rootSpacing,
      offsetReading,
    }),
    offsetRowsByTable: context.offsetRowsByTable,
  }
}

interface ReadBlockInput {
  spec: BlockSpec
  context: ReadContext
}

function readBlock({ spec, context }: ReadBlockInput): PlacedBlock | undefined {
  if (spec.children !== undefined) {
    const children = spec.children.flatMap(
      (child) => readBlock({ spec: child, context }) ?? [],
    )
    if (children.length === 0) return undefined
    return {
      block: {
        kind: 'container',
        id: spec.id,
        groupId: spec.groupId ?? spec.id,
        macroColumns: arrangeIntoMacroColumns({
          placed: children,
          spacing: innerSpacing,
          offsetReading: context.offsetReading,
        }),
        offsetRows: 0,
      },
      left: Math.min(...children.map(({ left }) => left)) - groupInsets.left,
      right:
        Math.max(...children.map(({ right }) => right)) + groupInsets.right,
      top: Math.min(...children.map(({ top }) => top)) - groupInsets.top,
      bottom:
        Math.max(...children.map(({ bottom }) => bottom)) + groupInsets.bottom,
    }
  }

  const members = spec.tableIds.flatMap((tableId) => {
    const position = context.positions.get(tableId)
    const table = context.tablesById.get(tableId)
    return position === undefined || table === undefined
      ? []
      : [getPlacedTable({ table, position })]
  })
  if (members.length === 0) return undefined

  const columns = clusterIntoColumns(members)
  const contentTop = Math.min(...members.map((member) => member.y))
  for (const column of columns)
    column.forEach((member, index) => {
      const previous = column[index - 1]
      const expectedY =
        previous === undefined
          ? contentTop
          : previous.y + previous.height + columnSpacing.tableGap
      context.offsetRowsByTable.set(
        member.id,
        toOffsetRows({
          distance: member.y - expectedY,
          offsetReading: context.offsetReading,
        }),
      )
    })

  const insets = getFrameInsets(spec)
  return {
    block: {
      kind: 'tables',
      id: spec.id,
      groupId: spec.groupId,
      clusterId: spec.clusterId,
      columns: columns.map((column) => column.map((member) => member.id)),
      offsetRows: 0,
    },
    left: Math.min(...members.map((member) => member.x)) - insets.left,
    right:
      Math.max(...members.map((member) => member.x + member.width)) +
      insets.right,
    top: contentTop - insets.top,
    bottom:
      Math.max(...members.map((member) => member.y + member.height)) +
      insets.bottom,
  }
}

interface ArrangeIntoMacroColumnsInput {
  placed: PlacedBlock[]
  spacing: LevelSpacing
  offsetReading: OffsetReading
}

function arrangeIntoMacroColumns({
  placed,
  spacing,
  offsetReading,
}: ArrangeIntoMacroColumnsInput): Block[][] {
  const macroColumns: PlacedBlock[][] = []
  for (const item of placed.toSorted((a, b) => a.left - b.left)) {
    const current = macroColumns.at(-1)
    const currentRight = Math.max(...(current ?? []).map(({ right }) => right))
    const joinsCurrent =
      current === undefined
        ? undefined
        : item.left < currentRight - tableGeometry.nominalWidth / 3
          ? current
          : undefined
    if (joinsCurrent === undefined) macroColumns.push([item])
    else joinsCurrent.push(item)
  }

  const levelTop = Math.min(...placed.map(({ top }) => top))
  return macroColumns.map((macroColumn) => {
    const sorted = macroColumn.toSorted((a, b) => a.top - b.top)
    return sorted.map((item, index) => {
      const previous = sorted[index - 1]
      const expectedTop =
        previous === undefined ? levelTop : previous.bottom + spacing.blockGap
      return {
        ...item.block,
        offsetRows: toOffsetRows({
          distance: item.top - expectedTop,
          offsetReading,
        }),
      }
    })
  })
}

interface GetPlacedTableInput {
  table: Table
  position: Point
}

function getPlacedTable({ table, position }: GetPlacedTableInput): PlacedTable {
  return {
    id: table.id,
    x: position.x,
    y: position.y,
    width: getTableWidth(table),
    height: getTableHeight(table),
  }
}

function clusterIntoColumns(members: PlacedTable[]) {
  const columns: PlacedTable[][] = []
  for (const member of members.toSorted((a, b) => a.x - b.x)) {
    const current = columns.at(-1)
    const anchorX = current?.[0]?.x ?? Number.NEGATIVE_INFINITY
    const isSameColumn = member.x - anchorX < tableGeometry.nominalWidth / 2
    if (isSameColumn ? current !== undefined : false) current?.push(member)
    else columns.push([member])
  }
  return columns.map((column) => column.toSorted((a, b) => a.y - b.y))
}

interface ToOffsetRowsInput {
  distance: number
  offsetReading: OffsetReading
}

function toOffsetRows({ distance, offsetReading }: ToOffsetRowsInput) {
  const rows = Math.max(0, distance / tableGeometry.rowHeight)
  return match(offsetReading)
    .with(OffsetReading.Exact, () => rows)
    .with(OffsetReading.WholeRows, () =>
      Math.min(maxOffsetRows, Math.round(rows)),
    )
    .exhaustive()
}

export function getGroupGridState(schema: Schema): ColumnsState {
  return {
    macroColumns: getGridLevel({ schema, specs: getBlocksForSchema(schema) }),
    offsetRowsByTable: new Map(),
  }
}

interface GetGridLevelInput {
  schema: Schema
  specs: BlockSpec[]
}

function getGridLevel({ schema, specs }: GetGridLevelInput): Block[][] {
  const specIdByTable = new Map(
    specs.flatMap((spec) =>
      spec.tableIds.map((tableId) => [tableId, spec.id] as const),
    ),
  )
  const specWeights = new Map<string, Map<string, number>>()
  for (const ref of schema.refs) {
    const source = specIdByTable.get(ref.source.tableId)
    const target = specIdByTable.get(ref.target.tableId)
    if (source === undefined || target === undefined || source === target)
      continue
    addWeight({ weightsById: specWeights, from: source, to: target })
    addWeight({ weightsById: specWeights, from: target, to: source })
  }

  const orderedSpecs = orderByTraversal({
    ids: specs.map((spec) => spec.id),
    weightsById: specWeights,
  }).flatMap((id) => specs.find((spec) => spec.id === id) ?? [])

  const macroCount = Math.max(1, Math.ceil(Math.sqrt(orderedSpecs.length)))
  const perMacro = Math.ceil(orderedSpecs.length / macroCount)
  const macroColumns: Block[][] = []

  orderedSpecs.forEach((spec, index) => {
    const macroIndex = Math.floor(index / perMacro)
    const block = getGridBlock({ schema, spec })
    const macroColumn = macroColumns[macroIndex]
    if (macroColumn === undefined) macroColumns[macroIndex] = [block]
    else macroColumn.push(block)
  })

  return macroColumns
}

interface GetGridBlockInput {
  schema: Schema
  spec: BlockSpec
}

function getGridBlock({ schema, spec }: GetGridBlockInput): Block {
  if (spec.children !== undefined)
    return {
      kind: 'container',
      id: spec.id,
      groupId: spec.groupId ?? spec.id,
      macroColumns: getGridLevel({ schema, specs: spec.children }),
      offsetRows: 0,
    }

  const tableWeights = new Map<string, Map<string, number>>()
  for (const ref of schema.refs) {
    const isInternal = [ref.source.tableId, ref.target.tableId].every(
      (tableId) => spec.tableIds.includes(tableId),
    )
    if (!isInternal) continue
    if (ref.source.tableId === ref.target.tableId) continue
    addWeight({
      weightsById: tableWeights,
      from: ref.source.tableId,
      to: ref.target.tableId,
    })
    addWeight({
      weightsById: tableWeights,
      from: ref.target.tableId,
      to: ref.source.tableId,
    })
  }
  const orderedTables = orderByTraversal({
    ids: spec.tableIds,
    weightsById: tableWeights,
  })
  const columnCount = Math.max(1, Math.ceil(Math.sqrt(orderedTables.length)))
  const perColumn = Math.ceil(orderedTables.length / columnCount)

  return {
    kind: 'tables',
    id: spec.id,
    groupId: spec.groupId,
    clusterId: spec.clusterId,
    columns: Array.from({ length: columnCount }, (_, columnIndex) =>
      orderedTables.slice(
        columnIndex * perColumn,
        (columnIndex + 1) * perColumn,
      ),
    ).filter((column) => column.length > 0),
    offsetRows: 0,
  }
}

interface AddWeightInput {
  weightsById: Map<string, Map<string, number>>
  from: string
  to: string
}

function addWeight({ weightsById, from, to }: AddWeightInput) {
  const weights = weightsById.get(from) ?? new Map<string, number>()
  weights.set(to, (weights.get(to) ?? 0) + 1)
  weightsById.set(from, weights)
}

interface OrderByTraversalInput {
  ids: string[]
  weightsById: Map<string, Map<string, number>>
}

function orderByTraversal({ ids, weightsById }: OrderByTraversalInput) {
  const degree = (id: string) =>
    [...(weightsById.get(id)?.values() ?? [])].reduce(
      (sum, weight) => sum + weight,
      0,
    )
  const visited = new Set<string>()
  const ordered: string[] = []
  const remaining = ids.toSorted((a, b) => degree(b) - degree(a))

  for (const startId of remaining) {
    if (visited.has(startId)) continue
    const queue = [startId]
    visited.add(startId)
    while (queue.length > 0) {
      const id = queue.shift()
      if (id === undefined) break
      ordered.push(id)
      const neighbours = [...(weightsById.get(id) ?? new Map<string, number>())]
        .filter(([neighbour]) =>
          ids.includes(neighbour) ? !visited.has(neighbour) : false,
        )
        .toSorted(([, a], [, b]) => b - a)
      for (const [neighbour] of neighbours) {
        visited.add(neighbour)
        queue.push(neighbour)
      }
    }
  }

  return ordered
}
