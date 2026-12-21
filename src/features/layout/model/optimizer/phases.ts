import type { Positions } from '#src/features/layout/model/geometry/index'
import {
  cheapScoreWeights,
  evaluateLayout,
  type LayoutEvaluation,
} from '#src/features/layout/model/metrics/index'
import {
  type RouteLayout,
  routeManhattan,
} from '#src/features/layout/model/routing/index'
import type { Schema, Table } from '#src/features/schema/index'
import { measure, recordProbe } from '#src/shared/probe/index'
import { createRandom, type Random } from '#src/shared/random/index'

import { optimizerConfig } from './config'
import type { StartState } from './mode'
import { applyRandomMove } from './moves'
import {
  cloneState,
  type ColumnsState,
  getStructureKey,
  realizeState,
} from './state'

export interface EvaluationContext {
  schema: Schema
  tablesById: Map<string, Table>
  route: RouteLayout
  penalty: (positions: Positions) => number
}

interface Candidate {
  state: ColumnsState
  key: string
  cheapScore: number
}

export interface FullCandidate extends LayoutEvaluation {
  state: ColumnsState
  positions: Positions
  displacementPenalty: number
  total: number
}

interface RunAnnealingInput {
  context: EvaluationContext
  starts: StartState[]
  iterations: number
  temperatureScale: number
  seed: number
}

export interface AnnealingResult {
  candidates: Candidate[]
  cheapEvaluations: number
  cheapMs: number
}

export function runAnnealing({
  context,
  starts,
  iterations,
  temperatureScale,
  seed,
}: RunAnnealingInput): AnnealingResult {
  const startedAt = performance.now()
  let candidates: Candidate[] = []
  let cheapEvaluations = 0

  starts.forEach((start, startIndex) => {
    for (
      let restart = 0;
      restart < optimizerConfig.restartsPerStart;
      restart += 1
    ) {
      const chain = runChain({
        context,
        state: start.state,
        iterations,
        temperatureScale,
        random: createRandom(seed * 7919 + startIndex * 104_729 + restart),
        candidates,
      })
      candidates = chain.candidates
      cheapEvaluations += chain.evaluations
    }
  })

  return {
    candidates,
    cheapEvaluations,
    cheapMs: performance.now() - startedAt,
  }
}

interface RunChainInput {
  context: EvaluationContext
  state: ColumnsState
  iterations: number
  temperatureScale: number
  random: Random
  candidates: Candidate[]
}

function runChain({
  context,
  state,
  iterations,
  temperatureScale,
  random,
  candidates,
}: RunChainInput) {
  let current = state
  let currentScore = evaluateCheap({ context, state: current })
  let bestScore = currentScore
  let offered = offerCandidate({
    candidates,
    candidate: {
      state: current,
      key: getStructureKey(current),
      cheapScore: currentScore,
    },
  })

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const progress = iteration / Math.max(1, iterations - 1)
    const temperature =
      temperatureScale *
      optimizerConfig.startTemperature *
      (optimizerConfig.endTemperature / optimizerConfig.startTemperature) **
        progress
    const proposal = measure('anneal.move', () =>
      applyRandomMove({ state: current, random }),
    )
    const proposalScore = evaluateCheap({ context, state: proposal })
    const delta = proposalScore - currentScore
    const accepted =
      delta <= 0 ? true : random.next() < Math.exp(-delta / temperature)
    if (!accepted) continue

    current = proposal
    currentScore = proposalScore
    if (currentScore < bestScore) {
      bestScore = currentScore
      const candidate = {
        state: cloneState(current),
        key: getStructureKey(current),
        cheapScore: currentScore,
      }
      offered = measure('anneal.offer', () =>
        offerCandidate({ candidates: offered, candidate }),
      )
    }
  }

  return { candidates: offered, evaluations: iterations + 1 }
}

interface OfferCandidateInput {
  candidates: Candidate[]
  candidate: Candidate
}

function offerCandidate({ candidates, candidate }: OfferCandidateInput) {
  const existing = candidates.find((item) => item.key === candidate.key)
  const isWorseDuplicate =
    existing === undefined ? false : existing.cheapScore <= candidate.cheapScore
  if (isWorseDuplicate) return candidates
  return [...candidates.filter((item) => item.key !== candidate.key), candidate]
    .toSorted((a, b) => a.cheapScore - b.cheapScore)
    .slice(0, optimizerConfig.topK)
}

interface EvaluateStateInput {
  context: EvaluationContext
  state: ColumnsState
}

export function evaluateCheap({ context, state }: EvaluateStateInput) {
  return measure('cheap.eval', () => {
    const positions = measure('cheap.realize', () =>
      realizeState({ state, tablesById: context.tablesById }),
    )
    const { score } = measureEvaluation({
      prefix: 'cheap',
      evaluate: () =>
        evaluateLayout({
          schema: context.schema,
          positions,
          route: routeManhattan,
          weights: cheapScoreWeights,
        }),
    })
    return score.total + context.penalty(positions)
  })
}

interface MeasureEvaluationInput {
  prefix: string
  evaluate: () => LayoutEvaluation
}

function measureEvaluation({ prefix, evaluate }: MeasureEvaluationInput) {
  const startedAt = performance.now()
  const evaluation = evaluate()
  const ms = performance.now() - startedAt
  recordProbe({ name: `${prefix}.route`, ms: evaluation.routingMs })
  recordProbe({
    name: `${prefix}.metrics-and-score`,
    ms: ms - evaluation.routingMs,
  })
  return evaluation
}

export function evaluateFull({
  context,
  state,
}: EvaluateStateInput): FullCandidate {
  return measure('full.eval', () => {
    const positions = measure('full.realize', () =>
      realizeState({ state, tablesById: context.tablesById }),
    )
    const evaluation = measureEvaluation({
      prefix: 'full',
      evaluate: () =>
        evaluateLayout({
          schema: context.schema,
          positions,
          route: context.route,
        }),
    })
    const displacementPenalty = context.penalty(positions)
    return {
      ...evaluation,
      state,
      positions,
      displacementPenalty,
      total: evaluation.score.total + displacementPenalty,
    }
  })
}

interface PickBestByFullScoreInput {
  context: EvaluationContext
  candidates: Candidate[]
}

export function pickBestByFullScore({
  context,
  candidates,
}: PickBestByFullScoreInput) {
  const evaluated = candidates.map((candidate) => ({
    candidate,
    result: evaluateFull({ context, state: candidate.state }),
  }))
  const best = evaluated
    .map(({ result }) => result)
    .reduce((leader, result) => (result.total < leader.total ? result : leader))
  return { best, evaluated }
}

interface PolishInput {
  context: EvaluationContext
  start: FullCandidate
  seed: number
}

export function polish({ context, start, seed }: PolishInput) {
  const random = createRandom(seed * 104729 + 17)
  const evaluations = Math.min(
    optimizerConfig.maxPolishEvaluations,
    Math.max(
      optimizerConfig.minPolishEvaluations,
      Math.round(
        optimizerConfig.polishRouteBudget /
          Math.max(1, context.schema.refs.length),
      ),
    ),
  )
  const routingMs: number[] = []
  let best = start

  for (let iteration = 0; iteration < evaluations; iteration += 1) {
    const proposal = evaluateFull({
      context,
      state: applyRandomMove({ state: best.state, random }),
    })
    routingMs.push(proposal.routingMs)
    if (proposal.total < best.total) best = proposal
  }

  return { best, routingMs }
}
