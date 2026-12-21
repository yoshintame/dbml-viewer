import {
  getEndAnchors,
  type Positions,
} from '#src/features/layout/model/geometry/index'
import type { Metrics } from '#src/features/layout/model/metrics/index'
import {
  getBestScoreIndex,
  getMovedTables,
  getPinnedCandidates,
  getPlacedSchema,
  shortlistByCheapScore,
} from '#src/features/layout/model/pinned/index'
import type { Schema } from '#src/features/schema/index'
import type { EvaluationPool } from '#src/ports'

interface PinnedInsertion {
  positions: Positions
  total: number
  metrics: Metrics
  candidates: number
  fullEvaluations: number
  relaxedClusterFrame: boolean
  relaxedGroupFrame: boolean
}

interface InsertPinnedInput {
  schema: Schema
  base: Positions
  tableIds: string[]
  shortlistSize: number | undefined
}

export async function insertPinned(
  { pool }: { pool: EvaluationPool },
  { schema, base, tableIds, shortlistSize }: InsertPinnedInput,
): Promise<PinnedInsertion> {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const anchors = getEndAnchors(schema)
  let positions: Positions = new Map(base)
  let best: { total: number; metrics: Metrics } | undefined
  let candidates = 0
  let fullEvaluations = 0
  let relaxedClusterFrame = false
  let relaxedGroupFrame = false

  for (const tableId of tableIds) {
    const table = tablesById.get(tableId)
    if (table === undefined) throw new Error(`Unknown table ${tableId}`)
    const placedSchema = getPlacedSchema({
      schema,
      tableIds: new Set([...positions.keys(), tableId]),
    })
    const current = positions
    const spots = getPinnedCandidates({
      schema: placedSchema,
      positions: current,
      table,
    })
    const layouts = spots.points
      .map((point) => new Map(current).set(tableId, point))
      .filter((layout) => getMovedTables({ base, positions: layout }) === 0)
    if (layouts.length === 0)
      throw new Error(`No free spot for ${tableId} next to the pinned tables`)
    const shortlisted =
      shortlistSize === undefined
        ? layouts
        : shortlistByCheapScore({
            schema: placedSchema,
            anchors,
            layouts,
            keep: shortlistSize,
          })
    const scores = await pool.evaluatePositions({
      schema: placedSchema,
      layouts: shortlisted,
      anchors,
    })
    const bestIndex = getBestScoreIndex(scores)
    const layout = shortlisted[bestIndex]
    best = scores[bestIndex]
    if (layout === undefined) throw new Error(`No layout for ${tableId}`)
    positions = layout
    candidates += layouts.length
    fullEvaluations += shortlisted.length
    relaxedClusterFrame = relaxedClusterFrame ? true : spots.relaxedClusterFrame
    relaxedGroupFrame = relaxedGroupFrame ? true : spots.relaxedGroupFrame
  }

  if (best === undefined) throw new Error('No table to insert')
  const movedTables = getMovedTables({ base, positions })
  if (movedTables !== 0)
    throw new Error(`Pinned insertion moved ${movedTables} existing tables`)
  return {
    positions,
    total: best.total,
    metrics: best.metrics,
    candidates,
    fullEvaluations,
    relaxedClusterFrame,
    relaxedGroupFrame,
  }
}
