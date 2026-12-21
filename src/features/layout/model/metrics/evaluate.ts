import type { Positions } from '#src/features/layout/model/geometry/index'
import type {
  RoutedEdge,
  RouteLayout,
} from '#src/features/layout/model/routing/index'
import type { Schema } from '#src/features/schema/index'

import { computeMetrics, type Metrics } from './compute'
import {
  type ScoreBreakdown,
  scoreMetrics,
  type ScoreWeights,
  scoreWeights,
} from './score'

export interface LayoutEvaluation {
  edges: RoutedEdge[]
  metrics: Metrics
  score: ScoreBreakdown
  routingMs: number
}

export interface EvaluatedLayout {
  positions: Positions
  edges: RoutedEdge[]
  metrics: Metrics
  score: ScoreBreakdown
  runtimeMs: number
  routingMs: number[]
}

interface EvaluateLayoutInput {
  schema: Schema
  positions: Positions
  route: RouteLayout
  weights?: ScoreWeights
}

export function evaluateLayout({
  schema,
  positions,
  route,
  weights = scoreWeights,
}: EvaluateLayoutInput): LayoutEvaluation {
  const routedAt = performance.now()
  const edges = route({ schema, positions })
  const routingMs = performance.now() - routedAt
  const metrics = computeMetrics({ schema, positions, edges })
  return {
    edges,
    metrics,
    score: scoreMetrics({ metrics, weights }),
    routingMs,
  }
}
