import {
  getBlockInsets,
  getTableHeight,
  getTableWidth,
  type Point,
  type Positions,
  tableGeometry,
} from '#src/geometry/index'
import type { Schema, Table } from '#src/schema/index'

import {
  type Block,
  columnSpacing,
  type ColumnsState,
  getBlocksForSchema,
} from './state'

const maxDerivedOffsetRows = 10

interface PlacedTable {
  id: string
  x: number
  y: number
  width: number
  height: number
}

interface GetStateFromPositionsInput {
  schema: Schema
  positions: Positions
}

export function getStateFromPositions({
  schema,
  positions,
}: GetStateFromPositionsInput): ColumnsState {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const offsetRowsByTable = new Map<string, number>()

  const placedBlocks = getBlocksForSchema(schema).flatMap((blockSpec) => {
    const members = blockSpec.tableIds.flatMap((tableId) => {
      const position = positions.get(tableId)
      const table = tablesById.get(tableId)
      return position === undefined || table === undefined
        ? []
        : [getPlacedTable({ table, position })]
    })
    if (members.length === 0) return []

    const columns = clusterIntoColumns(members)
    const contentTop = Math.min(...members.map((member) => member.y))
    for (const column of columns) {
      column.forEach((member, index) => {
        const previous = column[index - 1]
        const expectedY =
          previous === undefined
            ? contentTop
            : previous.y + previous.height + columnSpacing.tableGap
        offsetRowsByTable.set(member.id, toOffsetRows(member.y - expectedY))
      })
    }

    const insets = getBlockInsets(blockSpec.groupId)
    const block: Block = {
      id: blockSpec.id,
      groupId: blockSpec.groupId,
      columns: columns.map((column) => column.map((member) => member.id)),
      offsetRows: 0,
    }
    return [
      {
        block,
        left: Math.min(...members.map((member) => member.x)) - insets.left,
        right:
          Math.max(...members.map((member) => member.x + member.width)) +
          insets.right,
        top: contentTop - insets.top,
        bottom:
          Math.max(...members.map((member) => member.y + member.height)) +
          insets.bottom,
      },
    ]
  })

  const macroColumns: (typeof placedBlocks)[] = []
  for (const placed of placedBlocks.toSorted((a, b) => a.left - b.left)) {
    const current = macroColumns.at(-1)
    const currentRight = Math.max(...(current ?? []).map((item) => item.right))
    const joinsCurrent =
      current === undefined
        ? undefined
        : placed.left < currentRight - tableGeometry.nominalWidth / 3
          ? current
          : undefined
    if (joinsCurrent === undefined) macroColumns.push([placed])
    else joinsCurrent.push(placed)
  }

  const globalTop = Math.min(...placedBlocks.map((placed) => placed.top))
  return {
    macroColumns: macroColumns.map((macroColumn) => {
      const sorted = macroColumn.toSorted((a, b) => a.top - b.top)
      return sorted.map((placed, index) => {
        const previous = sorted[index - 1]
        const expectedTop =
          previous === undefined
            ? globalTop
            : previous.bottom + columnSpacing.blockGap
        return {
          ...placed.block,
          offsetRows: toOffsetRows(placed.top - expectedTop),
        }
      })
    }),
    offsetRowsByTable,
  }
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

function toOffsetRows(distance: number) {
  return Math.min(
    maxDerivedOffsetRows,
    Math.max(0, Math.round(distance / tableGeometry.rowHeight)),
  )
}

export function getGroupGridState(schema: Schema): ColumnsState {
  const blockSpecs = getBlocksForSchema(schema)
  const blockIdByTable = new Map(
    blockSpecs.flatMap((spec) =>
      spec.tableIds.map((tableId) => [tableId, spec.id] as const),
    ),
  )
  const blockWeights = new Map<string, Map<string, number>>()
  for (const ref of schema.refs) {
    const source = blockIdByTable.get(ref.source.tableId)
    const target = blockIdByTable.get(ref.target.tableId)
    if (source === undefined || target === undefined || source === target)
      continue
    addWeight({ weightsById: blockWeights, from: source, to: target })
    addWeight({ weightsById: blockWeights, from: target, to: source })
  }

  const orderedSpecs = orderByTraversal({
    ids: blockSpecs.map((spec) => spec.id),
    weightsById: blockWeights,
  }).flatMap((id) => blockSpecs.find((spec) => spec.id === id) ?? [])

  const macroCount = Math.max(1, Math.ceil(Math.sqrt(orderedSpecs.length)))
  const perMacro = Math.ceil(orderedSpecs.length / macroCount)
  const macroColumns: Block[][] = []

  orderedSpecs.forEach((spec, index) => {
    const macroIndex = Math.floor(index / perMacro)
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
    const columns = Array.from({ length: columnCount }, (_, columnIndex) =>
      orderedTables.slice(
        columnIndex * perColumn,
        (columnIndex + 1) * perColumn,
      ),
    ).filter((column) => column.length > 0)

    const block: Block = {
      id: spec.id,
      groupId: spec.groupId,
      columns,
      offsetRows: 0,
    }
    const macroColumn = macroColumns[macroIndex]
    if (macroColumn === undefined) macroColumns[macroIndex] = [block]
    else macroColumn.push(block)
  })

  return { macroColumns, offsetRowsByTable: new Map() }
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
