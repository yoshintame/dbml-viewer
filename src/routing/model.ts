import type { Point } from '#src/geometry/index'

export interface RoutedEdge {
  refId: string
  points: Point[]
}

export const routingConfig = {
  nudgeShapeSegments: false,
  nudgeCommonEndPoint: true,
  nudgeTouchingColinear: true,
  unifyingNudging: true,
  shapeBufferDistance: 12,
  idealNudgingDistance: 10,
  segmentPenalty: 40,
  crossingPenalty: 0,
  sharedPathPenalty: 200,
  stubLength: 24,
}
