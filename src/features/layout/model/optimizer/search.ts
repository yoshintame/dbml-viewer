import type {
  EndAnchors,
  Positions,
} from '#src/features/layout/model/geometry/index'
import {
  evaluateLayout,
  type Metrics,
} from '#src/features/layout/model/metrics/index'
import {
  defaultRouteOptions,
  getRouteLayout,
  type RoutedEdge,
  type RouteEdges,
  type RouteOptions,
} from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'
import { countProbe, measure } from '#src/shared/probe/index'

import { getDisplacementPenalty, type StartState } from './mode'
import {
  evaluateFull,
  type EvaluationContext,
  type FullCandidate,
  pickBestByFullScore,
  polish,
  runAnnealing,
} from './phases'
import type { ColumnsState } from './state'

export interface SeedJob {
  schema: Schema
  routeOptions: RouteOptions
  starts: StartState[]
  iterations: number
  temperatureScale: number
  previous: Positions | undefined
  seed: number
}

export interface CandidateScore {
  cheap: number
  full: number
}

export interface SeedResult {
  seed: number
  best: FullCandidate
  cheapEvaluations: number
  cheapMs: number
  routingMs: number[]
  candidateScores: CandidateScore[]
}

interface CreateEvaluationContextInput {
  schema: Schema
  routeEdges: RouteEdges
  previous: Positions | undefined
  routeOptions?: RouteOptions | undefined
}

export function createEvaluationContext({
  schema,
  routeEdges,
  previous,
  routeOptions = defaultRouteOptions,
}: CreateEvaluationContextInput): EvaluationContext {
  return {
    schema,
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
    route: getRouteLayout({ routeEdges, options: routeOptions }),
    penalty: (positions: Positions) =>
      getDisplacementPenalty({ previous, next: positions }),
  }
}

interface RunSeedJobInput {
  job: SeedJob
  routeEdges: RouteEdges
}

export function runSeedJob({ job, routeEdges }: RunSeedJobInput): SeedResult {
  const {
    schema,
    routeOptions,
    starts,
    iterations,
    temperatureScale,
    previous,
    seed,
  } = job
  const context = createEvaluationContext({
    schema,
    routeEdges,
    previous,
    routeOptions,
  })

  const annealing = measure('anneal.total', () =>
    runAnnealing({
      context,
      starts,
      iterations,
      temperatureScale,
      seed,
    }),
  )
  const picked = measure('topk.total', () =>
    pickBestByFullScore({
      context,
      candidates: annealing.candidates,
    }),
  )
  const polished = measure('polish.total', () =>
    polish({ context, start: picked.best, seed }),
  )
  countProbe({ name: 'topk.evaluations', value: picked.evaluated.length })
  countProbe({
    name: 'polish.evaluations',
    value: polished.routingMs.length,
  })

  return {
    seed,
    best: polished.best,
    cheapEvaluations: annealing.cheapEvaluations,
    cheapMs: annealing.cheapMs,
    routingMs: [
      ...picked.evaluated.map(({ result }) => result.routingMs),
      ...polished.routingMs,
    ],
    candidateScores: picked.evaluated.map(({ candidate, result }) => ({
      cheap: candidate.cheapScore,
      full: result.total,
    })),
  }
}

export interface EvaluateStatesJob {
  schema: Schema
  routeOptions: RouteOptions
  previous: Positions | undefined
  states: ColumnsState[]
}

interface EvaluateStatesJobInput {
  job: EvaluateStatesJob
  routeEdges: RouteEdges
}

export function evaluateStatesJob({
  job,
  routeEdges,
}: EvaluateStatesJobInput): FullCandidate[] {
  const context = createEvaluationContext({
    schema: job.schema,
    routeEdges,
    previous: job.previous,
    routeOptions: job.routeOptions,
  })
  return job.states.map((state) => evaluateFull({ context, state }))
}

export interface EvaluatePositionsJob {
  schema: Schema
  layouts: Positions[]
  anchors?: EndAnchors | undefined
}

export interface PositionsScore {
  total: number
  metrics: Metrics
  edges: RoutedEdge[]
}

interface EvaluatePositionsJobInput {
  job: EvaluatePositionsJob
  routeEdges: RouteEdges
}

export function evaluatePositionsJob({
  job,
  routeEdges,
}: EvaluatePositionsJobInput): PositionsScore[] {
  const route = getRouteLayout({ routeEdges, anchors: job.anchors })
  return job.layouts.map((positions) =>
    measure('full.eval', () => {
      const { score, metrics, edges } = evaluateLayout({
        schema: job.schema,
        positions,
        route,
      })
      return { total: score.total, metrics, edges }
    }),
  )
}
