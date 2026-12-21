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
  markSpacing: boolean
}

export const defaultRouteOptions: RouteOptions = {
  nudgedFallback: true,
  markSpacing: true,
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
      markSpacing: options.markSpacing,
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

export const edgeDrawing = {
  cornerRadius: 9,
  hopRadius: 5,
  junctionRadius: 3.2,
  markerLength: 13,
} as const

export const markSpacing = {
  junctionToMarker: edgeDrawing.markerLength,
  junctionToCrossing: 3 * edgeDrawing.hopRadius,
  crossingToMarker: 3 * edgeDrawing.hopRadius,
} as const
