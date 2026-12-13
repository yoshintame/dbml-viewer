import type { Avoid } from 'libavoid-js'

import { layoutWithElkLayered, layoutWithElkStress } from '#src/engines/index'
import { type Positions, tableGeometry } from '#src/geometry/index'
import {
  cheapScoreWeights,
  computeMetrics,
  type Metrics,
  type ScoreBreakdown,
  scoreMetrics,
} from '#src/metrics/index'
import { createRandom } from '#src/random/index'
import {
  type RoutedEdge,
  routeManhattan,
  routeWithLibavoid,
} from '#src/routing/index'
import type { Schema, Table } from '#src/schema/index'

import { getDisplacement } from './displacement'
import { applyRandomMove } from './moves'
import { getGroupGridState, getStateFromPositions } from './start'
import {
  cloneState,
  type ColumnsState,
  getBlocksForSchema,
  getStructureKey,
  realizeState,
} from './state'

export const optimizerConfig = {
  iterationsPerTable: 500,
  minIterations: 4000,
  maxIterations: 10000,
  startTemperature: 400,
  endTemperature: 3,
  stabilityTemperatureScale: 0.1,
  restartsPerStart: 1,
  topK: 8,
  polishRouteBudget: 12_000,
  minPolishEvaluations: 100,
  maxPolishEvaluations: 400,
  displacementPerMovedTable: 300,
  displacementPerTableWidth: 150,
}

export interface OptimizerStats {
  starts: string[]
  iterationsPerStart: number
  cheapEvaluations: number
  cheapMs: number
  fullEvaluations: number
  routingMs: number[]
  candidateScores: { cheap: number; full: number }[]
  totalMs: number
}

export interface OptimizeResult {
  positions: Positions
  edges: RoutedEdge[]
  metrics: Metrics
  score: ScoreBreakdown
  displacementPenalty: number
  stats: OptimizerStats
}

interface OptimizeLayoutInput {
  schema: Schema
  avoid: Avoid
  seed: number
  previous?: Positions | undefined
  iterationScale?: number | undefined
}

interface Candidate {
  state: ColumnsState
  key: string
  cheapScore: number
}

export async function optimizeLayout({
  schema,
  avoid,
  seed,
  previous,
  iterationScale = 1,
}: OptimizeLayoutInput): Promise<OptimizeResult> {
  const startedAt = performance.now()
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const stats: OptimizerStats = {
    starts: [],
    iterationsPerStart: 0,
    cheapEvaluations: 0,
    cheapMs: 0,
    fullEvaluations: 0,
    routingMs: [],
    candidateScores: [],
    totalMs: 0,
  }

  function getPenalty(positions: Positions) {
    return previous === undefined
      ? 0
      : getDisplacementPenalty({ previous, next: positions })
  }

  function evaluateCheap(state: ColumnsState) {
    const evaluatedAt = performance.now()
    const positions = realizeState({ state, tablesById })
    const edges = routeManhattan({ schema, positions })
    const score =
      scoreMetrics(
        computeMetrics({ schema, positions, edges }),
        cheapScoreWeights,
      ).total + getPenalty(positions)
    stats.cheapEvaluations += 1
    stats.cheapMs += performance.now() - evaluatedAt
    return score
  }

  const starts = await getStartStates({ schema, previous })
  const iterations = Math.round(
    iterationScale *
      Math.min(
        optimizerConfig.maxIterations,
        Math.max(
          optimizerConfig.minIterations,
          schema.tables.length * optimizerConfig.iterationsPerTable,
        ),
      ),
  )
  stats.iterationsPerStart = iterations
  const temperatureScale =
    previous === undefined ? 1 : optimizerConfig.stabilityTemperatureScale
  const topCandidates: Candidate[] = []

  function offerCandidate(candidate: Candidate) {
    const existing = topCandidates.find((item) => item.key === candidate.key)
    const isWorseDuplicate =
      existing === undefined
        ? false
        : existing.cheapScore <= candidate.cheapScore
    if (isWorseDuplicate) return
    const merged = [
      ...topCandidates.filter((item) => item.key !== candidate.key),
      candidate,
    ]
      .toSorted((a, b) => a.cheapScore - b.cheapScore)
      .slice(0, optimizerConfig.topK)
    topCandidates.splice(0, topCandidates.length, ...merged)
  }

  const chains = starts.flatMap((start, startIndex) =>
    Array.from({ length: optimizerConfig.restartsPerStart }, (_, restart) => ({
      ...start,
      chainSeed: seed * 7919 + startIndex * 104_729 + restart,
    })),
  )

  chains.forEach(({ name, state: startState, chainSeed }) => {
    stats.starts.push(name)
    const random = createRandom(chainSeed)
    let current = startState
    let currentScore = evaluateCheap(current)
    let best: Candidate = {
      state: current,
      key: getStructureKey(current),
      cheapScore: currentScore,
    }
    offerCandidate(best)

    for (let iteration = 0; iteration < iterations; iteration += 1) {
      const progress = iteration / Math.max(1, iterations - 1)
      const temperature =
        temperatureScale *
        optimizerConfig.startTemperature *
        (optimizerConfig.endTemperature / optimizerConfig.startTemperature) **
          progress
      const proposal = applyRandomMove(current, random)
      const proposalScore = evaluateCheap(proposal)
      const delta = proposalScore - currentScore
      const accepted =
        delta <= 0 ? true : random.next() < Math.exp(-delta / temperature)
      if (!accepted) continue

      current = proposal
      currentScore = proposalScore
      if (currentScore < best.cheapScore) {
        best = {
          state: cloneState(current),
          key: getStructureKey(current),
          cheapScore: currentScore,
        }
        offerCandidate(best)
      }
    }
  })

  function evaluateFull(state: ColumnsState) {
    const positions = realizeState({ state, tablesById })
    const routedAt = performance.now()
    const edges = routeWithLibavoid({ avoid, schema, positions })
    stats.routingMs.push(performance.now() - routedAt)
    stats.fullEvaluations += 1
    const metrics = computeMetrics({ schema, positions, edges })
    const score = scoreMetrics(metrics)
    const displacementPenalty = getPenalty(positions)
    return {
      state,
      positions,
      edges,
      metrics,
      score,
      displacementPenalty,
      total: score.total + displacementPenalty,
    }
  }

  const evaluated = topCandidates.map((candidate) => {
    const result = evaluateFull(candidate.state)
    stats.candidateScores.push({
      cheap: candidate.cheapScore,
      full: result.total,
    })
    return result
  })

  let polished = evaluated.reduce((best, candidate) =>
    candidate.total < best.total ? candidate : best,
  )
  const polishRandom = createRandom(seed * 104729 + 17)
  const polishEvaluations = Math.min(
    optimizerConfig.maxPolishEvaluations,
    Math.max(
      optimizerConfig.minPolishEvaluations,
      Math.round(
        optimizerConfig.polishRouteBudget / Math.max(1, schema.refs.length),
      ),
    ),
  )
  for (let iteration = 0; iteration < polishEvaluations; iteration += 1) {
    const proposal = evaluateFull(applyRandomMove(polished.state, polishRandom))
    if (proposal.total < polished.total) polished = proposal
  }

  const winner = polished
  stats.totalMs = performance.now() - startedAt
  return {
    positions: winner.positions,
    edges: winner.edges,
    metrics: winner.metrics,
    score: winner.score,
    displacementPenalty: winner.displacementPenalty,
    stats,
  }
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

interface GetStartStatesInput {
  schema: Schema
  previous: Positions | undefined
}

async function getStartStates({ schema, previous }: GetStartStatesInput) {
  if (previous !== undefined) {
    const state = getStateFromPositions({ schema, positions: previous })
    return [{ name: 'previous', state: insertMissingTables({ schema, state }) }]
  }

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
