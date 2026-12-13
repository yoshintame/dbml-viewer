import type { Avoid } from 'libavoid-js'

import { inferClusters } from '#src/analysis/index'
import type { Positions } from '#src/geometry/index'
import type { EvaluatedLayout } from '#src/metrics/index'
import { measure, measureAsync } from '#src/probe/index'
import type { Cluster, Schema } from '#src/schema/index'

import {
  defaultOptimizerTuning,
  optimizerConfig,
  type OptimizerTuning,
} from './config'
import { getOptimizeMode } from './mode'
import { evaluateCheap, evaluateFull, type FullCandidate } from './phases'
import { evaluateStates, runSeedJobs } from './pool'
import { refine } from './refine'
import {
  type CandidateScore,
  createEvaluationContext,
  type SeedResult,
} from './search'

export interface SeedSummary {
  seed: number
  score: number
}

export interface OptimizerStats {
  starts: string[]
  iterationsPerStart: number
  cheapEvaluations: number
  cheapMs: number
  fullEvaluations: number
  candidateScores: CandidateScore[]
  seeds: SeedSummary[]
  bestSeed: number
  refine: RefineSummary
  finalRoute?: FinalRouteSummary | undefined
}

export interface RefineSummary {
  passes: number
  evaluations: number
  ms: number
  gain: number
}

export interface FinalRouteSummary {
  ms: number
  searchScore: number
  finalScore: number
}

export interface OptimizeResult extends EvaluatedLayout {
  clusters: Cluster[]
  displacementPenalty: number
  stats: OptimizerStats
}

interface OptimizeLayoutInput {
  schema: Schema
  avoid: Avoid
  seed: number
  previous?: Positions | undefined
  iterationScale?: number | undefined
  seedCount?: number | undefined
  parallel?: boolean | undefined
  autoClusters?: boolean | undefined
  refinePasses?: number | undefined
  tuning?: Partial<OptimizerTuning> | undefined
}

export async function optimizeLayout({
  schema: input,
  avoid,
  seed,
  previous,
  iterationScale = 1,
  seedCount = optimizerConfig.seedCount,
  parallel = optimizerConfig.parallelSeeds,
  autoClusters = optimizerConfig.autoClusters,
  refinePasses = optimizerConfig.maxRefinePasses,
  tuning: tuningOverrides,
}: OptimizeLayoutInput): Promise<OptimizeResult> {
  const startedAt = performance.now()
  const tuning = { ...defaultOptimizerTuning, ...tuningOverrides }
  const routeOptions = { nudgedFallback: !tuning.finalNudgeOnly }
  const schema = autoClusters
    ? {
        ...input,
        clusters: measure('analysis.clusters', () => inferClusters(input)),
      }
    : input
  const mode = await measureAsync('start.total', () =>
    getOptimizeMode({ schema, previous }),
  )
  const iterations = getIterationsPerStart({
    tableCount: schema.tables.length,
    iterationScale,
  })
  const seeds = Array.from(
    { length: Math.max(1, seedCount) },
    (_, index) => seed * Math.max(1, seedCount) + index,
  )

  const results = await measureAsync('seeds.wall', () =>
    runSeedJobs({
      jobs: seeds.map((jobSeed) => ({
        schema,
        routeOptions,
        starts: mode.starts,
        iterations,
        temperatureScale: mode.temperatureScale,
        previous: mode.previous,
        seed: jobSeed,
      })),
      avoid,
      parallel: seeds.length > 1 ? parallel : false,
    }),
  )
  const winner = pickWinner(results)
  const refinedAt = performance.now()
  const refined = await measureAsync('refine.wall', () =>
    refine({
      schema,
      start: winner.best,
      maxPasses: refinePasses,
      prefilter: getRefinePrefilter({
        schema,
        avoid,
        previous: mode.previous,
        keep: tuning.refinePrefilter,
      }),
      evaluateStates: (states) =>
        evaluateStates({
          schema,
          routeOptions,
          previous: mode.previous,
          states,
          avoid,
          parallel,
        }),
    }),
  )
  const refineMs = performance.now() - refinedAt
  const finalRoutedAt = performance.now()
  const best = tuning.finalNudgeOnly
    ? measure('final.route', () =>
        evaluateFull({
          context: createEvaluationContext({
            schema,
            avoid,
            previous: mode.previous,
          }),
          state: refined.best.state,
        }),
      )
    : refined.best
  const finalRoute = tuning.finalNudgeOnly
    ? {
        ms: performance.now() - finalRoutedAt,
        searchScore: refined.best.total,
        finalScore: best.total,
      }
    : undefined
  const routingMs = [
    ...results.flatMap((result) => result.routingMs),
    ...refined.routingMs,
    ...(tuning.finalNudgeOnly ? [best.routingMs] : []),
  ]

  return {
    clusters: schema.clusters,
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
      cheapEvaluations: results.reduce(
        (sum, result) => sum + result.cheapEvaluations,
        0,
      ),
      cheapMs: results.reduce((sum, result) => sum + result.cheapMs, 0),
      fullEvaluations: routingMs.length,
      candidateScores: winner.candidateScores,
      seeds: results.map((result) => ({
        seed: result.seed,
        score: result.best.total,
      })),
      bestSeed: winner.seed,
      refine: {
        passes: refined.passes,
        evaluations: refined.routingMs.length,
        ms: refineMs,
        gain: winner.best.total - refined.best.total,
      },
      finalRoute,
    },
  }
}

interface GetRefinePrefilterInput {
  schema: Schema
  avoid: Avoid
  previous: Positions | undefined
  keep: number
}

function getRefinePrefilter({
  schema,
  avoid,
  previous,
  keep,
}: GetRefinePrefilterInput) {
  if (keep <= 0) return undefined
  const context = createEvaluationContext({ schema, avoid, previous })
  return {
    keep,
    cheapScore: (state: FullCandidate['state']) =>
      evaluateCheap({ context, state }),
  }
}

function pickWinner(results: SeedResult[]) {
  const [first, ...rest] = results
  if (first === undefined) throw new Error('No seed results')
  return rest.reduce(
    (leader, result) =>
      result.best.total < leader.best.total ? result : leader,
    first,
  )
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
