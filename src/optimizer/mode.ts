import { layoutWithElkLayered, layoutWithElkStress } from '#src/engines/index'
import { type Positions, tableGeometry } from '#src/geometry/index'
import type { Schema, Table } from '#src/schema/index'

import { optimizerConfig } from './config'
import { getDisplacement } from './displacement'
import { getGroupGridState, getStateFromPositions } from './start'
import { cloneState, type ColumnsState, getBlocksForSchema } from './state'

export interface StartState {
  name: string
  state: ColumnsState
}

export interface OptimizeMode {
  starts: StartState[]
  temperatureScale: number
  penalty: (positions: Positions) => number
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
      penalty: () => 0,
    }

  const state = getStateFromPositions({ schema, positions: previous })
  return {
    starts: [
      { name: 'previous', state: insertMissingTables({ schema, state }) },
    ],
    temperatureScale: optimizerConfig.stabilityTemperatureScale,
    penalty: (positions) =>
      getDisplacementPenalty({ previous, next: positions }),
  }
}

async function getFreshStarts(schema: Schema): Promise<StartState[]> {
  const layered = await layoutWithElkLayered(schema)
  const stress = await layoutWithElkStress(schema)
  return [
    {
      name: 'elk-layered',
      state: getStateFromPositions({ schema, positions: layered }),
    },
    {
      name: 'elk-stress',
      state: getStateFromPositions({ schema, positions: stress }),
    },
    { name: 'group-grid', state: getGroupGridState(schema) },
  ]
}

interface GetDisplacementPenaltyInput {
  previous: Positions
  next: Positions
}

function getDisplacementPenalty({
  previous,
  next,
}: GetDisplacementPenaltyInput) {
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
    next.macroColumns.flat().flatMap((block) => block.columns.flat()),
  )
  const blockSpecs = getBlocksForSchema(schema)

  for (const table of schema.tables) {
    if (placed.has(table.id)) continue
    const spec = blockSpecs.find((candidate) =>
      candidate.tableIds.includes(table.id),
    )
    const existingBlock = next.macroColumns
      .flat()
      .find((block) => block.id === spec?.id)

    if (existingBlock === undefined) {
      const macroIndex = getMostConnectedMacroColumn({
        schema,
        state: next,
        table,
      })
      const macroColumn = next.macroColumns[macroIndex]
      const block = {
        id: spec?.id ?? `table:${table.id}`,
        groupId: table.groupId,
        columns: [[table.id]],
        offsetRows: 0,
      }
      if (macroColumn === undefined) next.macroColumns.push([block])
      else macroColumn.push(block)
    } else {
      const shortest = existingBlock.columns.reduce((best, column) =>
        column.length < best.length ? column : best,
      )
      shortest.push(table.id)
    }
    placed.add(table.id)
  }

  return next
}

interface GetMostConnectedMacroColumnInput {
  schema: Schema
  state: ColumnsState
  table: Table
}

function getMostConnectedMacroColumn({
  schema,
  state,
  table,
}: GetMostConnectedMacroColumnInput) {
  const neighbourIds = new Set(
    schema.refs.flatMap((ref) =>
      ref.source.tableId === table.id
        ? [ref.target.tableId]
        : ref.target.tableId === table.id
          ? [ref.source.tableId]
          : [],
    ),
  )
  const counts = state.macroColumns.map(
    (macroColumn) =>
      macroColumn
        .flatMap((block) => block.columns.flat())
        .filter((tableId) => neighbourIds.has(tableId)).length,
  )
  const best = Math.max(0, ...counts)
  return best === 0 ? state.macroColumns.length - 1 : counts.indexOf(best)
}
