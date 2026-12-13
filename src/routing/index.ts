export {
  type AttemptedEdge,
  buildRouter,
  createLibavoidRouter,
  defaultLibavoidRouteOptions,
  defaultRouterSettings,
  type LibavoidRouteOptions,
  loadAvoid,
  readRoutes,
  type RoutedConnector,
  type RouterSettings,
} from './libavoid'
export { routeManhattan } from './manhattan'
export { type RouteLayout, type RoutedEdge, routingConfig } from './model'
export { countSharedSegments } from './overlaps'
export { simplifyPolyline } from './polyline'
