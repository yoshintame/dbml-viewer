import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/geometry/index'
import { evaluateLayout, type Metrics } from '#src/metrics/index'
import { countProbe, measure } from '#src/probe/index'
import {
  createLibavoidRouter,
  defaultLibavoidRouteOptions,
  type LibavoidRouteOptions,
} from '#src/routing/index'
import type { Schema } from '#src/schema/index'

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
  routeOptions: LibavoidRouteOptions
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
  avoid: Avoid
  previous: Positions | undefined
  routeOptions?: LibavoidRouteOptions | undefined
}

export function createEvaluationContext({
  schema,
  avoid,
  previous,
  routeOptions = defaultLibavoidRouteOptions,
}: CreateEvaluationContextInput): EvaluationContext {
  return {
    schema,
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
    route: createLibavoidRouter(avoid, routeOptions),
    penalty: (positions: Positions) =>
      getDisplacementPenalty({ previous, next: positions }),
  }
}

interface RunSeedJobInput {
  job: SeedJob
  avoid: Avoid
}

export function runSeedJob({ job, avoid }: RunSeedJobInput): SeedResult {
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
    avoid,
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
  routeOptions: LibavoidRouteOptions
  previous: Positions | undefined
  states: ColumnsState[]
}

interface EvaluateStatesJobInput {
  job: EvaluateStatesJob
  avoid: Avoid
}

export function evaluateStatesJob({
  job,
  avoid,
}: EvaluateStatesJobInput): FullCandidate[] {
  const context = createEvaluationContext({
    schema: job.schema,
    avoid,
    previous: job.previous,
    routeOptions: job.routeOptions,
  })
  return job.states.map((state) => evaluateFull({ context, state }))
}

export interface EvaluatePositionsJob {
  schema: Schema
  layouts: Positions[]
}

export interface PositionsScore {
  total: number
  metrics: Metrics
}

interface EvaluatePositionsJobInput {
  job: EvaluatePositionsJob
  avoid: Avoid
}

export function evaluatePositionsJob({
  job,
  avoid,
}: EvaluatePositionsJobInput): PositionsScore[] {
  const route = createLibavoidRouter(avoid)
  return job.layouts.map((positions) =>
    measure('full.eval', () => {
      const { score, metrics } = evaluateLayout({
        schema: job.schema,
        positions,
        route,
      })
      return { total: score.total, metrics }
    }),
  )
}
