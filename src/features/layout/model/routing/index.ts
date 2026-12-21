export { routeManhattan } from './manhattan'
export {
  defaultRouteOptions,
  edgeDrawing,
  getRouteLayout,
  type RouteEdges,
  type RouteLayout,
  type RouteOptions,
  type RoutedEdge,
  routingConfig,
} from './model'
export { countSharedSegments } from './overlaps'
export { getPortsByEdge, haveCommonPort } from './ports'
export { getCommonPrefix } from './prefix'
export { getJunctions } from './junctions'
export { simplifyPolyline } from './polyline'
export { reorderChannels } from './reorder'
export { getMarkConflicts, MarkConflictKind, spaceEdgeMarks } from './spacing'
