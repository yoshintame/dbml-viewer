import type { Point, Positions } from '#src/geometry/index'
import type { Schema } from '#src/schema/index'

export interface RoutedEdge {
  refId: string
  points: Point[]
}

interface RouteLayoutInput {
  schema: Schema
  positions: Positions
}

export type RouteLayout = (input: RouteLayoutInput) => RoutedEdge[]

export const routingConfig = {
  nudgeShapeSegments: false,
  nudgeCommonEndPoint: false,
  nudgeTouchingColinear: true,
  unifyingNudging: true,
  shapeBufferDistance: 12,
  idealNudgingDistance: 10,
  segmentPenalty: 40,
  crossingPenalty: 0,
  sharedPathPenalty: 200,
  stubLength: 24,
}
