import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/geometry/index'
import type { EvaluatedLayout } from '#src/metrics/index'
import { createLibavoidRouter } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

import { optimizerConfig } from './config'
import { getOptimizeMode } from './mode'
import { pickBestByFullScore, polish, runAnnealing } from './phases'

export interface OptimizerStats {
  starts: string[]
  iterationsPerStart: number
  cheapEvaluations: number
  cheapMs: number
  fullEvaluations: number
  candidateScores: { cheap: number; full: number }[]
}

export interface OptimizeResult extends EvaluatedLayout {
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

export async function optimizeLayout({
  schema,
  avoid,
  seed,
  previous,
  iterationScale = 1,
}: OptimizeLayoutInput): Promise<OptimizeResult> {
  const startedAt = performance.now()
  const mode = await getOptimizeMode({ schema, previous })
  const context = {
    schema,
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
    route: createLibavoidRouter(avoid),
    penalty: mode.penalty,
  }
  const iterations = getIterationsPerStart({
    tableCount: schema.tables.length,
    iterationScale,
  })

  const annealing = runAnnealing({
    context,
    starts: mode.starts,
    iterations,
    temperatureScale: mode.temperatureScale,
    seed,
  })
  const picked = pickBestByFullScore({
    context,
    candidates: annealing.candidates,
  })
  const polished = polish({ context, start: picked.best, seed })
  const { best } = polished
  const routingMs = [
    ...picked.evaluated.map(({ result }) => result.routingMs),
    ...polished.routingMs,
  ]

  return {
    positions: best.positions,
    edges: best.edges,
    metrics: best.metrics,
    score: best.score,
    displacementPenalty: best.displacementPenalty,
    runtimeMs: performance.now() - startedAt,
    routingMs,
    stats: {
      starts: mode.starts.map(({ name }) => name),
      iterationsPerStart: iterations,
      cheapEvaluations: annealing.cheapEvaluations,
      cheapMs: annealing.cheapMs,
      fullEvaluations: routingMs.length,
      candidateScores: picked.evaluated.map(({ candidate, result }) => ({
        cheap: candidate.cheapScore,
        full: result.total,
      })),
    },
  }
}

interface GetIterationsPerStartInput {
  tableCount: number
  iterationScale: number
}

function getIterationsPerStart({
  tableCount,
  iterationScale,
}: GetIterationsPerStartInput) {
  return Math.round(
    iterationScale *
      Math.min(
        optimizerConfig.maxIterations,
        Math.max(
          optimizerConfig.minIterations,
          tableCount * optimizerConfig.iterationsPerTable,
        ),
      ),
  )
}
