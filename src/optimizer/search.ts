import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/geometry/index'
import { createLibavoidRouter } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

import { getDisplacementPenalty, type StartState } from './mode'
import {
  type FullCandidate,
  pickBestByFullScore,
  polish,
  runAnnealing,
} from './phases'

export interface SeedJob {
  schema: Schema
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

interface RunSeedJobInput {
  job: SeedJob
  avoid: Avoid
}

export function runSeedJob({ job, avoid }: RunSeedJobInput): SeedResult {
  const { schema, starts, iterations, temperatureScale, previous, seed } = job
  const context = {
    schema,
    tablesById: new Map(schema.tables.map((table) => [table.id, table])),
    route: createLibavoidRouter(avoid),
    penalty: (positions: Positions) =>
      getDisplacementPenalty({ previous, next: positions }),
  }

  const annealing = runAnnealing({
    context,
    starts,
    iterations,
    temperatureScale,
    seed,
  })
  const picked = pickBestByFullScore({
    context,
    candidates: annealing.candidates,
  })
  const polished = polish({ context, start: picked.best, seed })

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
