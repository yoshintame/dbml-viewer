import { type Avoid, AvoidLib, type ConnRef, type Router } from 'libavoid-js'

import {
  countSharedSegments,
  type EndAnchors,
  getEndAnchors,
  getEndOffset,
  getSegments,
  getTableRects,
  isAxisAligned,
  type Point,
  type Positions,
  type Rect,
  reorderChannels,
  type RoutedEdge,
  routeManhattan,
  routingConfig,
  Side,
  simplifyPolyline,
  spaceEdgeMarks,
} from '#src/features/layout/index'
import {
  getRefEndKey,
  type RefEnd,
  type Schema,
} from '#src/features/schema/index'
import type { EdgeRouter } from '#src/ports'
import { countProbe, measure, recordProbe } from '#src/shared/probe/index'
import { hashText } from '#src/shared/random/index'

let loadedAvoid: Avoid | undefined
const abortedInstances = new WeakSet<Avoid>()

enum RoutingPass {
  Bundled = 'bundled',
  Nudged = 'nudged',
}

interface LibavoidRouter extends EdgeRouter {
  getCrashedPasses: () => string[]
}

interface LibavoidRouterOptions {
  skippedPasses?: string[] | undefined
}

export async function loadAvoid() {
  if (loadedAvoid !== undefined) return loadedAvoid
  await AvoidLib.load()
  loadedAvoid = AvoidLib.getInstance()
  return loadedAvoid
}

export function createLibavoidRouter(
  avoid: Avoid,
  { skippedPasses = [] }: LibavoidRouterOptions = {},
) {
  const crashedPasses: string[] = []
  const guard = {
    avoid,
    skippedPasses: new Set(skippedPasses),
    crashedPasses,
  }
  return {
    routeEdges: ({ schema, positions, nudgedFallback, markSpacing, anchors }) =>
      routeWithLibavoid({
        guard,
        schema,
        positions,
        nudgedFallback,
        markSpacing,
        anchors: anchors ?? getEndAnchors(schema),
      }),
    getCrashedPasses: () => [...crashedPasses],
  } satisfies LibavoidRouter
}

interface CrashGuard {
  avoid: Avoid
  skippedPasses: Set<string>
  crashedPasses: string[]
}

interface RouteWithLibavoidInput {
  avoid: Avoid
  schema: Schema
  positions: Positions
  anchors: EndAnchors
}

interface RouteWithPassesInput {
  guard: CrashGuard
  schema: Schema
  positions: Positions
  nudgedFallback: boolean
  anchors: EndAnchors
}

interface RouteWithLibavoidOptionsInput extends RouteWithPassesInput {
  markSpacing: boolean
}

function routeWithLibavoid({
  guard,
  schema,
  positions,
  nudgedFallback,
  markSpacing,
  anchors,
}: RouteWithLibavoidOptionsInput): RoutedEdge[] {
  return measure('libavoid.layout', () => {
    const edges = routeWithPasses({
      guard,
      schema,
      positions,
      nudgedFallback,
      anchors,
    })
    const reordered = measure('libavoid.reorder-channels', () =>
      reorderChannels({ schema, positions, edges }),
    )
    if (!markSpacing) return reordered
    return measure('libavoid.mark-spacing', () =>
      spaceEdgeMarks({ schema, positions, edges: reordered }),
    )
  })
}

function routeWithPasses({
  guard,
  schema,
  positions,
  nudgedFallback,
  anchors,
}: RouteWithPassesInput): RoutedEdge[] {
  const { avoid } = guard
  const bundled = measure('libavoid.bundled-pass', () =>
    runGuardedPass({
      guard,
      pass: RoutingPass.Bundled,
      schema,
      positions,
      run: () =>
        routeWithBuffers({
          avoid,
          schema,
          positions,
          anchors,
          bundleCommonPorts: true,
        }),
      fallback: () => routeManhattan({ schema, positions, anchors }),
    }),
  )
  if (!nudgedFallback) return bundled
  const bundledShared = measure('libavoid.shared-check', () =>
    countSharedSegments({ schema, edges: bundled }),
  )
  if (bundledShared === 0) return bundled

  const nudged = measure('libavoid.nudged-pass', () =>
    runGuardedPass({
      guard,
      pass: RoutingPass.Nudged,
      schema,
      positions,
      run: () =>
        routeWithBuffers({
          avoid,
          schema,
          positions,
          anchors,
          bundleCommonPorts: false,
        }),
      fallback: () => bundled,
    }),
  )
  return measure('libavoid.shared-check', () =>
    countSharedSegments({ schema, edges: nudged }),
  ) < bundledShared
    ? nudged
    : bundled
}

interface RunGuardedPassInput {
  guard: CrashGuard
  pass: RoutingPass
  schema: Schema
  positions: Positions
  run: () => RoutedEdge[]
  fallback: () => RoutedEdge[]
}

function runGuardedPass({
  guard,
  pass,
  schema,
  positions,
  run,
  fallback,
}: RunGuardedPassInput) {
  const isSkipped = abortedInstances.has(guard.avoid)
    ? true
    : guard.skippedPasses.size === 0
      ? false
      : guard.skippedPasses.has(getPassKey({ pass, schema, positions }))
  if (isSkipped) return fallback()

  try {
    return run()
  } catch (error) {
    if (!isWasmAbort(error)) throw error
    abortedInstances.add(guard.avoid)
    guard.crashedPasses.push(getPassKey({ pass, schema, positions }))
    countProbe({ name: 'libavoid.crashes', value: 1 })
    return fallback()
  }
}

function isWasmAbort(error: unknown) {
  return error instanceof WebAssembly.RuntimeError
    ? true
    : /abort/i.test(String(error))
}

interface GetPassKeyInput {
  pass: RoutingPass
  schema: Schema
  positions: Positions
}

function getPassKey({ pass, schema, positions }: GetPassKeyInput) {
  const scene = JSON.stringify([
    [...getTableRects({ schema, positions })],
    schema.refs.map(({ source, target }) => [
      getRefEndKey(source),
      getRefEndKey(target),
    ]),
  ])
  return `${pass}:${hashText(scene)}`
}

interface RouteWithBuffersInput extends RouteWithLibavoidInput {
  bundleCommonPorts: boolean
}

function routeWithBuffers({
  avoid,
  schema,
  positions,
  anchors,
  bundleCommonPorts,
}: RouteWithBuffersInput): RoutedEdge[] {
  let edges: AttemptedEdge[] = []
  for (const bufferDistance of getBufferDistances()) {
    edges = measure('libavoid.route-once', () =>
      routeOnce({
        avoid,
        schema,
        positions,
        anchors,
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
    routeManhattan({ schema, positions, anchors }).map((edge) => [
      edge.refId,
      edge,
    ]),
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
  anchors,
  bufferDistance,
  bundleCommonPorts,
}: RouteOnceInput): AttemptedEdge[] {
  countProbe({ name: 'libavoid.routed-refs', value: schema.refs.length })
  const setupStartedAt = performance.now()
  const rectsByTable = getTableRects({ schema, positions })
  const { router, connectors } = buildRouter({
    avoid,
    schema,
    anchors,
    rectsByTable,
    settings: {
      ...defaultRouterSettings,
      shapeBufferDistance: bufferDistance,
      pinOffset:
        (defaultRouterSettings.pinOffset * bufferDistance) /
        routingConfig.shapeBufferDistance,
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

    return measure('libavoid.read-routes', () =>
      readRoutes({ schema, rectsByTable, connectors }),
    )
  } finally {
    measure('libavoid.router-delete', () => {
      router.delete()
    })
  }
}

export interface RouterSettings {
  shapeBufferDistance: number
  pinOffset: number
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
  pinOffset: routingConfig.stubLength - routingConfig.shapeBufferDistance,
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

interface RoutedConnector {
  refId: string
  connector: ConnRef
}

interface BuildRouterInput {
  avoid: Avoid
  schema: Schema
  anchors?: EndAnchors | undefined
  rectsByTable: Map<string, Rect>
  settings: RouterSettings
}

export function buildRouter({
  avoid,
  schema,
  anchors = getEndAnchors(schema),
  rectsByTable,
  settings,
}: BuildRouterInput) {
  const router = new avoid.Router(avoid.RouterFlag.OrthogonalRouting)
  applyRouterSettings({ avoid, router, settings })

  const shapesByTable = new Map(
    [...rectsByTable].map(
      ([tableId, rect]) =>
        [
          tableId,
          router.addShape(
            getObstacleRect({ rect, pinOffset: settings.pinOffset }),
          ),
        ] as const,
    ),
  )
  const pinClassByPort = new Map<string, number>()

  function getPinClass(end: RefEnd) {
    const key = getRefEndKey(end)
    const existing = pinClassByPort.get(key)
    if (existing !== undefined) return existing
    const shape = shapesByTable.get(end.tableId)
    const rect = rectsByTable.get(end.tableId)
    if (shape === undefined || rect === undefined)
      throw new Error(`Unknown table ${end.tableId}`)
    const classId = pinClassByPort.size + 1
    const y = getEndOffset({ anchors, end })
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
        pin: getPinClass(ref.source),
      },
      {
        shape: targetShape,
        pin: getPinClass(ref.target),
      },
    )
    return { refId: ref.id, connector }
  })

  return { router, shapesByTable, connectors }
}

interface GetObstacleRectInput {
  rect: Rect
  pinOffset: number
}

export function getObstacleRect({ rect, pinOffset }: GetObstacleRectInput) {
  return {
    x: rect.x - pinOffset,
    y: rect.y,
    width: rect.width + 2 * pinOffset,
    height: rect.height,
  }
}

interface AttachStubsInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
  edges: AttemptedEdge[]
}

function attachStubs({ schema, rectsByTable, edges }: AttachStubsInput) {
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  return edges.map((edge) => {
    const ref = refsById.get(edge.refId)
    const [start, end] = [edge.points[0], edge.points.at(-1)]
    if (ref === undefined || start === undefined || end === undefined)
      return edge
    const points = [
      getTableSidePoint({
        point: start,
        rect: rectsByTable.get(ref.source.tableId),
      }),
      ...edge.points,
      getTableSidePoint({
        point: end,
        rect: rectsByTable.get(ref.target.tableId),
      }),
    ]
    return { ...edge, points: simplifyPolyline(points) }
  })
}

interface GetTableSidePointInput {
  point: Point
  rect: Rect | undefined
}

function getTableSidePoint({ point, rect }: GetTableSidePointInput) {
  if (rect === undefined) return point
  const isLeft = point.x < rect.x + rect.width / 2
  return { x: isLeft ? rect.x : rect.x + rect.width, y: point.y }
}

interface ApplyRouterSettingsInput {
  avoid: Avoid
  router: Router
  settings: RouterSettings
}

export function applyRouterSettings({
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

interface ReadRoutesInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
  connectors: RoutedConnector[]
}

export function readRoutes({
  schema,
  rectsByTable,
  connectors,
}: ReadRoutesInput): AttemptedEdge[] {
  const edges = connectors.map(({ refId, connector }) => {
    const points = simplifyPolyline(
      connector.displayRoute().map((point) => ({ x: point.x, y: point.y })),
    )
    return {
      refId,
      points,
      isValid: connector.hasValidRoute() ? isOrthogonal(points) : false,
    }
  })
  return attachStubs({ schema, rectsByTable, edges })
}

function isOrthogonal(points: Point[]) {
  return getSegments(points).every((segment) => isAxisAligned(segment))
}
