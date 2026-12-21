import type { EndAnchors } from '#src/features/layout/model/geometry/index'
import { measure } from '#src/shared/probe/index'

import {
  defaultRouteOptions,
  type RouteEdges,
  type RouteLayout,
  type RouteOptions,
} from './model'
import { reorderChannels } from './reorder'
import { spaceEdgeMarks } from './spacing'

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
  return ({ schema, positions }) => {
    const routed = routeEdges({
      schema,
      positions,
      nudgedFallback: options.nudgedFallback,
      anchors,
    })
    const reordered = measure('routing.reorder-channels', () =>
      reorderChannels({ schema, positions, edges: routed }),
    )
    if (!options.spaceMarks) return reordered
    return measure('routing.mark-spacing', () =>
      spaceEdgeMarks({ schema, positions, edges: reordered }),
    )
  }
}
