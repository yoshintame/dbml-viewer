import { layoutWithElkLayered, layoutWithElkStress } from '#src/engines/index'
import { type Positions, tableGeometry } from '#src/geometry/index'
import { measure, measureAsync } from '#src/probe/index'
import type { Schema, Table } from '#src/schema/index'

import { optimizerConfig } from './config'
import { getDisplacement } from './displacement'
import {
  getGroupGridState,
  getStateFromPositions,
  OffsetReading,
} from './start'
import {
  type Block,
  type BlockLevel,
  cloneState,
  type ColumnsState,
  getAllBlocks,
  getBlocksForSchema,
  getTableBlocks,
} from './state'

export interface StartState {
  name: string
  state: ColumnsState
}

export interface OptimizeMode {
  starts: StartState[]
  temperatureScale: number
  previous: Positions | undefined
}

interface GetOptimizeModeInput {
  schema: Schema
  previous: Positions | undefined
}

export async function getOptimizeMode({
  schema,
  previous,
}: GetOptimizeModeInput): Promise<OptimizeMode> {
  if (previous === undefined)
    return {
      starts: await getFreshStarts(schema),
      temperatureScale: 1,
      previous: undefined,
    }

  const state = getStateFromPositions({ schema, positions: previous })
  return {
    starts: [
      { name: 'previous', state: insertMissingTables({ schema, state }) },
    ],
    temperatureScale: optimizerConfig.stabilityTemperatureScale,
    previous,
  }
}

async function getFreshStarts(schema: Schema): Promise<StartState[]> {
  const layered = await measureAsync('start.elk-layered', () =>
    layoutWithElkLayered(schema),
  )
  const stress = await measureAsync('start.elk-stress', () =>
    layoutWithElkStress(schema),
  )
  return measure('start.read-states', () => [
    {
      name: 'elk-layered',
      state: getStateFromPositions({
        schema,
        positions: layered,
        offsetReading: OffsetReading.WholeRows,
      }),
    },
    {
      name: 'elk-stress',
      state: getStateFromPositions({
        schema,
        positions: stress,
        offsetReading: OffsetReading.WholeRows,
      }),
    },
    { name: 'group-grid', state: getGroupGridState(schema) },
  ])
}

interface GetDisplacementPenaltyInput {
  previous: Positions | undefined
  next: Positions
}

export function getDisplacementPenalty({
  previous,
  next,
}: GetDisplacementPenaltyInput) {
  if (previous === undefined) return 0
  const displacement = getDisplacement({ previous, next })
  const totalDistance = [...displacement.distanceByTable.values()].reduce(
    (sum, distance) => sum + distance,
    0,
  )
  return (
    displacement.movedTables * optimizerConfig.displacementPerMovedTable +
    (totalDistance / tableGeometry.nominalWidth) *
      optimizerConfig.displacementPerTableWidth
  )
}

interface InsertMissingTablesInput {
  schema: Schema
  state: ColumnsState
}

function insertMissingTables({
  schema,
  state,
}: InsertMissingTablesInput): ColumnsState {
  const next = cloneState(state)
  const placed = new Set(
    getTableBlocks(next).flatMap((block) => block.columns.flat()),
  )
  const blockSpecs = getBlocksForSchema(schema)

  for (const table of schema.tables) {
    if (placed.has(table.id)) continue
    const parentSpec = blockSpecs.find((spec) =>
      spec.tableIds.includes(table.id),
    )
    const leafSpec =
      parentSpec?.children?.find((spec) => spec.tableIds.includes(table.id)) ??
      parentSpec
    const existingBlock = getTableBlocks(next).find(
      (block) => block.id === leafSpec?.id,
    )
    const container = getAllBlocks(next)
      .flatMap((block) => (block.kind === 'container' ? [block] : []))
      .find((block) => block.id === parentSpec?.id)

    if (existingBlock !== undefined) {
      const shortest = existingBlock.columns.reduce((best, column) =>
        column.length < best.length ? column : best,
      )
      shortest.push(table.id)
    } else {
      const block: Block = {
        kind: 'tables',
        id: leafSpec?.id ?? `table:${table.id}`,
        groupId: leafSpec?.groupId,
        clusterId: leafSpec?.clusterId,
        columns: [[table.id]],
        offsetRows: 0,
      }
      const isNested = parentSpec?.children !== undefined
      const level = isNested ? container : next
      const target: Block =
        level === undefined
          ? {
              kind: 'container',
              id: parentSpec?.id ?? block.id,
              groupId: parentSpec?.groupId ?? block.id,
              macroColumns: [[block]],
              offsetRows: 0,
            }
          : block
      appendToMostConnected({
        schema,
        level: level ?? next,
        table,
        block: target,
      })
    }
    placed.add(table.id)
  }

  return next
}

interface AppendToMostConnectedInput {
  schema: Schema
  level: BlockLevel
  table: Table
  block: Block
}

function appendToMostConnected({
  schema,
  level,
  table,
  block,
}: AppendToMostConnectedInput) {
  const neighbourIds = new Set(
    schema.refs.flatMap((ref) =>
      ref.source.tableId === table.id
        ? [ref.target.tableId]
        : ref.target.tableId === table.id
          ? [ref.source.tableId]
          : [],
    ),
  )
  const counts = level.macroColumns.map(
    (macroColumn) =>
      getTableBlocks({ macroColumns: [macroColumn] })
        .flatMap((block) => block.columns.flat())
        .filter((tableId) => neighbourIds.has(tableId)).length,
  )
  const best = Math.max(0, ...counts)
  const macroColumn =
    level.macroColumns[
      best === 0 ? level.macroColumns.length - 1 : counts.indexOf(best)
    ]
  if (macroColumn === undefined) level.macroColumns.push([block])
  else macroColumn.push(block)
}
