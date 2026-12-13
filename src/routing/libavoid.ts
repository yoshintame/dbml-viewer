import { type Avoid, AvoidLib, type ConnRef, type Router } from 'libavoid-js'

import {
  getFieldRowOffset,
  getSegments,
  getTableRects,
  isAxisAligned,
  type Point,
  type Positions,
  type Rect,
  Side,
} from '#src/geometry/index'
import { countProbe, measure, recordProbe } from '#src/probe/index'
import type { Schema } from '#src/schema/index'

import { routeManhattan } from './manhattan'
import { type RoutedEdge, type RouteLayout, routingConfig } from './model'
import { countSharedSegments } from './overlaps'
import { simplifyPolyline } from './polyline'

let loadedAvoid: Avoid | undefined

export async function loadAvoid() {
  if (loadedAvoid !== undefined) return loadedAvoid
  await AvoidLib.load()
  loadedAvoid = AvoidLib.getInstance()
  return loadedAvoid
}

export interface LibavoidRouteOptions {
  nudgedFallback: boolean
}

export const defaultLibavoidRouteOptions: LibavoidRouteOptions = {
  nudgedFallback: true,
}

export function createLibavoidRouter(
  avoid: Avoid,
  options: LibavoidRouteOptions = defaultLibavoidRouteOptions,
): RouteLayout {
  return ({ schema, positions }) =>
    routeWithLibavoid({ avoid, schema, positions, options })
}

interface RouteWithLibavoidInput {
  avoid: Avoid
  schema: Schema
  positions: Positions
}

interface RouteWithLibavoidOptionsInput extends RouteWithLibavoidInput {
  options: LibavoidRouteOptions
}

function routeWithLibavoid({
  avoid,
  schema,
  positions,
  options,
}: RouteWithLibavoidOptionsInput): RoutedEdge[] {
  return measure('libavoid.layout', () => {
    const bundled = measure('libavoid.bundled-pass', () =>
      routeWithBuffers({
        avoid,
        schema,
        positions,
        bundleCommonPorts: true,
      }),
    )
    if (!options.nudgedFallback) return bundled
    const bundledShared = measure('libavoid.shared-check', () =>
      countSharedSegments({ schema, edges: bundled }),
    )
    if (bundledShared === 0) return bundled

    const nudged = measure('libavoid.nudged-pass', () =>
      routeWithBuffers({
        avoid,
        schema,
        positions,
        bundleCommonPorts: false,
      }),
    )
    return measure('libavoid.shared-check', () =>
      countSharedSegments({ schema, edges: nudged }),
    ) < bundledShared
      ? nudged
      : bundled
  })
}

interface RouteWithBuffersInput extends RouteWithLibavoidInput {
  bundleCommonPorts: boolean
}

function routeWithBuffers({
  avoid,
  schema,
  positions,
  bundleCommonPorts,
}: RouteWithBuffersInput): RoutedEdge[] {
  let edges: AttemptedEdge[] = []
  for (const bufferDistance of getBufferDistances()) {
    edges = measure('libavoid.route-once', () =>
      routeOnce({
        avoid,
        schema,
        positions,
        bufferDistance,
        bundleCommonPorts,
      }),
    )
    if (edges.every((edge) => edge.isValid)) break
    countProbe({ name: 'libavoid.buffer-retries', value: 1 })
  }

  const invalidRefIds = new Set(
    edges.filter((edge) => !edge.isValid).map((edge) => edge.refId),
  )
  if (invalidRefIds.size === 0)
    return edges.map(({ refId, points }) => ({ refId, points }))
  countProbe({ name: 'libavoid.manhattan-fallbacks', value: 1 })

  const fallbackByRef = new Map(
    routeManhattan({ schema, positions }).map((edge) => [edge.refId, edge]),
  )
  return edges.map(({ refId, points }) =>
    invalidRefIds.has(refId)
      ? (fallbackByRef.get(refId) ?? { refId, points })
      : { refId, points },
  )
}

function getBufferDistances() {
  const distances: number[] = []
  for (
    let distance = routingConfig.shapeBufferDistance;
    distance >= 2;
    distance /= 2
  )
    distances.push(distance)
  return distances
}

export interface AttemptedEdge extends RoutedEdge {
  isValid: boolean
}

interface RouteOnceInput extends RouteWithBuffersInput {
  bufferDistance: number
}

function routeOnce({
  avoid,
  schema,
  positions,
  bufferDistance,
  bundleCommonPorts,
}: RouteOnceInput): AttemptedEdge[] {
  countProbe({ name: 'libavoid.routed-refs', value: schema.refs.length })
  const setupStartedAt = performance.now()
  const { router, connectors } = buildRouter({
    avoid,
    schema,
    rectsByTable: getTableRects({ schema, positions }),
    settings: {
      ...defaultRouterSettings,
      shapeBufferDistance: bufferDistance,
      nudgeCommonEndPoint: !bundleCommonPorts,
    },
  })

  try {
    recordProbe({
      name: 'libavoid.router-setup',
      ms: performance.now() - setupStartedAt,
    })
    measure('libavoid.process-transaction', () => {
      router.processTransaction()
    })

    return measure('libavoid.read-routes', () => readRoutes(connectors))
  } finally {
    measure('libavoid.router-delete', () => {
      router.delete()
    })
  }
}

export interface RouterSettings {
  shapeBufferDistance: number
  idealNudgingDistance: number
  segmentPenalty: number
  crossingPenalty: number
  sharedPathPenalty: number
  nudgeShapeSegments: boolean
  nudgeCommonEndPoint: boolean
  nudgeTouchingColinear: boolean
  unifyingNudging: boolean
  improveHyperedgeJunctions: boolean
  penaliseSharedPathsAtConnEnds: boolean
}

export const defaultRouterSettings: RouterSettings = {
  shapeBufferDistance: routingConfig.shapeBufferDistance,
  idealNudgingDistance: routingConfig.idealNudgingDistance,
  segmentPenalty: routingConfig.segmentPenalty,
  crossingPenalty: routingConfig.crossingPenalty,
  sharedPathPenalty: routingConfig.sharedPathPenalty,
  nudgeShapeSegments: routingConfig.nudgeShapeSegments,
  nudgeCommonEndPoint: false,
  nudgeTouchingColinear: routingConfig.nudgeTouchingColinear,
  unifyingNudging: routingConfig.unifyingNudging,
  improveHyperedgeJunctions: true,
  penaliseSharedPathsAtConnEnds: false,
}

export interface RoutedConnector {
  refId: string
  connector: ConnRef
}

interface BuildRouterInput {
  avoid: Avoid
  schema: Schema
  rectsByTable: Map<string, Rect>
  settings: RouterSettings
}

export function buildRouter({
  avoid,
  schema,
  rectsByTable,
  settings,
}: BuildRouterInput) {
  const router = new avoid.Router(avoid.RouterFlag.OrthogonalRouting)
  applyRouterSettings({ avoid, router, settings })

  const shapesByTable = new Map(
    [...rectsByTable].map(
      ([tableId, rect]) => [tableId, router.addShape(rect)] as const,
    ),
  )
  const pinClassByPort = new Map<string, number>()

  function getPinClass(tableId: string, fieldIndex: number) {
    const key = `${tableId}#${fieldIndex}`
    const existing = pinClassByPort.get(key)
    if (existing !== undefined) return existing
    const shape = shapesByTable.get(tableId)
    const rect = rectsByTable.get(tableId)
    if (shape === undefined || rect === undefined)
      throw new Error(`Unknown table ${tableId}`)
    const classId = pinClassByPort.size + 1
    const y = getFieldRowOffset(fieldIndex)
    for (const side of [Side.Left, Side.Right]) {
      const pin = shape.addPin({
        classId,
        x: side === Side.Left ? 0 : 1,
        y: y / rect.height,
        proportional: true,
        directions:
          side === Side.Left
            ? avoid.ConnDirFlag.ConnDirLeft
            : avoid.ConnDirFlag.ConnDirRight,
      })
      pin.setExclusive(false)
    }
    pinClassByPort.set(key, classId)
    return classId
  }

  const connectors: RoutedConnector[] = schema.refs.map((ref) => {
    const sourceShape = shapesByTable.get(ref.source.tableId)
    const targetShape = shapesByTable.get(ref.target.tableId)
    if (sourceShape === undefined || targetShape === undefined)
      throw new Error(`Unknown table in ${ref.id}`)
    const connector = router.addConnector(
      {
        shape: sourceShape,
        pin: getPinClass(ref.source.tableId, ref.source.fieldIndex),
      },
      {
        shape: targetShape,
        pin: getPinClass(ref.target.tableId, ref.target.fieldIndex),
      },
    )
    return { refId: ref.id, connector }
  })

  return { router, shapesByTable, connectors }
}

interface ApplyRouterSettingsInput {
  avoid: Avoid
  router: Router
  settings: RouterSettings
}

function applyRouterSettings({
  avoid,
  router,
  settings,
}: ApplyRouterSettingsInput) {
  const { RoutingParameter, RoutingOption } = avoid
  router.setRoutingParameter(
    RoutingParameter.shapeBufferDistance,
    settings.shapeBufferDistance,
  )
  router.setRoutingParameter(
    RoutingParameter.idealNudgingDistance,
    settings.idealNudgingDistance,
  )
  router.setRoutingParameter(
    RoutingParameter.segmentPenalty,
    settings.segmentPenalty,
  )
  router.setRoutingParameter(
    RoutingParameter.crossingPenalty,
    settings.crossingPenalty,
  )
  router.setRoutingParameter(
    RoutingParameter.fixedSharedPathPenalty,
    settings.sharedPathPenalty,
  )
  router.setRoutingOption(
    RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes,
    settings.nudgeShapeSegments,
  )
  router.setRoutingOption(
    RoutingOption.nudgeSharedPathsWithCommonEndPoint,
    settings.nudgeCommonEndPoint,
  )
  router.setRoutingOption(
    RoutingOption.nudgeOrthogonalTouchingColinearSegments,
    settings.nudgeTouchingColinear,
  )
  router.setRoutingOption(
    RoutingOption.performUnifyingNudgingPreprocessingStep,
    settings.unifyingNudging,
  )
  router.setRoutingOption(
    RoutingOption.improveHyperedgeRoutesMovingJunctions,
    settings.improveHyperedgeJunctions,
  )
  router.setRoutingOption(
    RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds,
    settings.penaliseSharedPathsAtConnEnds,
  )
}

export function readRoutes(connectors: RoutedConnector[]): AttemptedEdge[] {
  return connectors.map(({ refId, connector }) => {
    const points = simplifyPolyline(
      connector.displayRoute().map((point) => ({ x: point.x, y: point.y })),
    )
    return {
      refId,
      points,
      isValid: connector.hasValidRoute() ? isOrthogonal(points) : false,
    }
  })
}

function isOrthogonal(points: Point[]) {
  return getSegments(points).every((segment) => isAxisAligned(segment))
}
