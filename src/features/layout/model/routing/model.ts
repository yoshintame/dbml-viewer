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
  spaceMarks: boolean
}

export const defaultRouteOptions: RouteOptions = {
  nudgedFallback: true,
  spaceMarks: true,
}

interface RouteEdgesInput extends RouteLayoutInput {
  nudgedFallback: boolean
  anchors?: EndAnchors | undefined
}

export type RouteEdges = (input: RouteEdgesInput) => RoutedEdge[]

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

export const minMarkDistance = {
  junctionToMarker: edgeDrawing.markerLength,
  junctionToCrossing: 3 * edgeDrawing.hopRadius,
  crossingToMarker: 3 * edgeDrawing.hopRadius,
} as const
