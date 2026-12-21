import type {
  EndAnchors,
  Point,
  Positions,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

export interface RoutedEdge {
  refId: string
  points: Point[]
}

interface RouteLayoutInput {
  schema: Schema
  positions: Positions
}

export type RouteLayout = (input: RouteLayoutInput) => RoutedEdge[]

export interface RouteOptions {
  nudgedFallback: boolean
}

export const defaultRouteOptions: RouteOptions = {
  nudgedFallback: true,
}

interface RouteEdgesInput extends RouteLayoutInput, RouteOptions {
  anchors?: EndAnchors | undefined
}

export type RouteEdges = (input: RouteEdgesInput) => RoutedEdge[]

interface GetRouteLayoutInput {
  routeEdges: RouteEdges
  options?: RouteOptions | undefined
  anchors?: EndAnchors | undefined
}

export function getRouteLayout({
  routeEdges,
  options = defaultRouteOptions,
  anchors,
}: GetRouteLayoutInput): RouteLayout {
  return ({ schema, positions }) =>
    routeEdges({
      schema,
      positions,
      nudgedFallback: options.nudgedFallback,
      anchors,
    })
}

export const routingConfig = {
  nudgeShapeSegments: false,
  nudgeTouchingColinear: true,
  unifyingNudging: true,
  shapeBufferDistance: 12,
  idealNudgingDistance: 10,
  segmentPenalty: 40,
  crossingPenalty: 0,
  sharedPathPenalty: 200,
  stubLength: 24,
}
