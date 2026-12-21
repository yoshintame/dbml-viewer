import { inferClusters } from '#src/features/layout/model/analysis/index'
import type { Positions } from '#src/features/layout/model/geometry/index'
import type { EvaluatedLayout } from '#src/features/layout/model/metrics/index'
import {
  type CandidateScore,
  createEvaluationContext,
  defaultOptimizerTuning,
  evaluateCheap,
  type FullCandidate,
  getFreshMode,
  getStabilityMode,
  optimizerConfig,
  type OptimizerTuning,
  refine,
  type SeedResult,
  type StartPositions,
} from '#src/features/layout/model/optimizer/index'
import { defaultRouteOptions } from '#src/features/layout/model/routing/index'
import type { Cluster, Schema } from '#src/features/schema/index'
import type { EdgeRouter, EvaluationPool, StartLayouts } from '#src/ports'
import { measure, measureAsync } from '#src/shared/probe/index'

import { createInlinePool } from './inline-pool'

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

export interface LayoutDeps {
  router: EdgeRouter
  startLayouts: StartLayouts
  pool: EvaluationPool
}

export interface LayoutSchemaInput {
  schema: Schema
  seed: number
  previous?: Positions | undefined
  iterationScale?: number | undefined
  seedCount?: number | undefined
  autoClusters?: boolean | undefined
  refinePasses?: number | undefined
  tuning?: Partial<OptimizerTuning> | undefined
}

export async function layoutSchema(
  { router, startLayouts, pool }: LayoutDeps,
  {
    schema: input,
    seed,
    previous,
    iterationScale = 1,
    seedCount = optimizerConfig.seedCount,
    autoClusters = optimizerConfig.autoClusters,
    refinePasses = optimizerConfig.maxRefinePasses,
    tuning: tuningOverrides,
  }: LayoutSchemaInput,
): Promise<OptimizeResult> {
  const startedAt = performance.now()
  const tuning = { ...defaultOptimizerTuning, ...tuningOverrides }
  const routeOptions = {
    nudgedFallback: !tuning.finalNudgeOnly,
    markSpacing: !tuning.finalNudgeOnly,
  }
  const schema = autoClusters
    ? {
        ...input,
        clusters: measure('analysis.clusters', () => inferClusters(input)),
      }
    : input
  const mode = await measureAsync('start.total', async () =>
    previous === undefined
      ? getFreshMode({
          schema,
          ...(await getStartPositions({ schema, startLayouts })),
        })
      : getStabilityMode({ schema, previous }),
  )
  const iterations = getIterationsPerStart({
    tableCount: schema.tables.length,
    iterationScale,
  })
  const seeds = Array.from(
    { length: Math.max(1, seedCount) },
    (_, index) => seed * Math.max(1, seedCount) + index,
  )

  const seedPool = seeds.length > 1 ? pool : createInlinePool(router.routeEdges)
  const results = await measureAsync('seeds.wall', () =>
    seedPool.runSeedJobs(
      seeds.map((jobSeed) => ({
        schema,
        routeOptions,
        starts: mode.starts,
        iterations,
        temperatureScale: mode.temperatureScale,
        previous: mode.previous,
        seed: jobSeed,
      })),
    ),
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
        router,
        previous: mode.previous,
        keep: tuning.refinePrefilter,
      }),
      evaluateStates: (states) =>
        pool.evaluateStates({
          schema,
          routeOptions,
          previous: mode.previous,
          states,
        }),
    }),
  )
  const refineMs = performance.now() - refinedAt
  const finalRoutedAt = performance.now()
  const best = tuning.finalNudgeOnly
    ? await measureAsync('final.route', () =>
        routeFinalState(pool, {
          schema,
          previous: mode.previous,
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

interface RouteFinalStateInput {
  schema: Schema
  previous: Positions | undefined
  state: FullCandidate['state']
}

async function routeFinalState(
  pool: EvaluationPool,
  { schema, previous, state }: RouteFinalStateInput,
) {
  const [routed] = await pool.evaluateStates({
    schema,
    routeOptions: defaultRouteOptions,
    previous,
    states: [state],
  })
  if (routed === undefined) throw new Error('The pool routed no final layout')
  return routed
}

interface GetStartPositionsInput {
  schema: Schema
  startLayouts: StartLayouts
}

async function getStartPositions({
  schema,
  startLayouts,
}: GetStartPositionsInput): Promise<StartPositions> {
  const layered = await measureAsync('start.elk-layered', () =>
    startLayouts.layered(schema),
  )
  const stress = await measureAsync('start.elk-stress', () =>
    startLayouts.stress(schema),
  )
  return { layered, stress }
}

interface GetRefinePrefilterInput {
  schema: Schema
  router: EdgeRouter
  previous: Positions | undefined
  keep: number
}

function getRefinePrefilter({
  schema,
  router,
  previous,
  keep,
}: GetRefinePrefilterInput) {
  if (keep <= 0) return undefined
  const context = createEvaluationContext({
    schema,
    routeEdges: router.routeEdges,
    previous,
  })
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
