import {
  type EndAnchors,
  getEndAnchors,
  getEndOffset,
  getPort,
  getTableRects,
  type Point,
  type Positions,
  type Rect,
  Side,
} from '#src/features/layout/model/geometry/index'
import type { Ref, Schema } from '#src/features/schema/index'

import { type RoutedEdge, routingConfig } from './model'
import { simplifyPolyline } from './polyline'

interface RouteManhattanInput {
  schema: Schema
  positions: Positions
  anchors?: EndAnchors | undefined
}

export function routeManhattan({
  schema,
  positions,
  anchors = getEndAnchors(schema),
}: RouteManhattanInput): RoutedEdge[] {
  const rectsByTable = getTableRects({ schema, positions })
  return schema.refs.map((ref) => ({
    refId: ref.id,
    points: getManhattanRoute({ anchors, ref, rectsByTable }),
  }))
}

interface GetManhattanRouteInput {
  anchors: EndAnchors
  ref: Ref
  rectsByTable: Map<string, Rect>
}

function getManhattanRoute({
  anchors,
  ref,
  rectsByTable,
}: GetManhattanRouteInput): Point[] {
  const source = rectsByTable.get(ref.source.tableId)
  const target = rectsByTable.get(ref.target.tableId)
  if (source === undefined || target === undefined)
    throw new Error(`Unknown table in ${ref.id}`)

  const sides = getFacingSides(source, target)
  const start = getPort({
    rect: source,
    offset: getEndOffset({ anchors, end: ref.source }),
    side: sides.source,
  })
  const end = getPort({
    rect: target,
    offset: getEndOffset({ anchors, end: ref.target }),
    side: sides.target,
  })
  const channelX =
    sides.source === sides.target
      ? sides.source === Side.Right
        ? Math.max(start.x, end.x) + routingConfig.stubLength
        : Math.min(start.x, end.x) - routingConfig.stubLength
      : (start.x + end.x) / 2

  return simplifyPolyline([
    start,
    { x: channelX, y: start.y },
    { x: channelX, y: end.y },
    end,
  ])
}

function getFacingSides(source: Rect, target: Rect) {
  if (target.x >= source.x + source.width)
    return { source: Side.Right, target: Side.Left }
  if (source.x >= target.x + target.width)
    return { source: Side.Left, target: Side.Right }
  const maxRight = Math.max(source.x + source.width, target.x + target.width)
  const rightDetour =
    2 * maxRight - source.x - source.width - target.x - target.width
  const leftDetour = source.x + target.x - 2 * Math.min(source.x, target.x)
  const side = rightDetour <= leftDetour ? Side.Right : Side.Left
  return { source: side, target: side }
}
