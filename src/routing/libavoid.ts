import { type Avoid, AvoidLib } from 'libavoid-js'

import {
  getFieldRowOffset,
  getSegments,
  getTableRects,
  isAxisAligned,
  type Point,
  type Positions,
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

export function createLibavoidRouter(avoid: Avoid): RouteLayout {
  return ({ schema, positions }) =>
    routeWithLibavoid({ avoid, schema, positions })
}

interface RouteWithLibavoidInput {
  avoid: Avoid
  schema: Schema
  positions: Positions
}

function routeWithLibavoid({
  avoid,
  schema,
  positions,
}: RouteWithLibavoidInput): RoutedEdge[] {
  return measure('libavoid.layout', () => {
    const bundled = measure('libavoid.bundled-pass', () =>
      routeWithBuffers({
        avoid,
        schema,
        positions,
        bundleCommonPorts: true,
      }),
    )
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

interface AttemptedEdge extends RoutedEdge {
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
  const rectsByTable = getTableRects({ schema, positions })
  const router = new avoid.Router(avoid.RouterFlag.OrthogonalRouting)

  try {
    router.setRoutingParameter(
      avoid.RoutingParameter.shapeBufferDistance,
      bufferDistance,
    )
    router.setRoutingParameter(
      avoid.RoutingParameter.idealNudgingDistance,
      routingConfig.idealNudgingDistance,
    )
    router.setRoutingParameter(
      avoid.RoutingParameter.segmentPenalty,
      routingConfig.segmentPenalty,
    )
    router.setRoutingParameter(
      avoid.RoutingParameter.crossingPenalty,
      routingConfig.crossingPenalty,
    )
    router.setRoutingParameter(
      avoid.RoutingParameter.fixedSharedPathPenalty,
      routingConfig.sharedPathPenalty,
    )
    router.setRoutingOption(
      avoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes,
      routingConfig.nudgeShapeSegments,
    )
    router.setRoutingOption(
      avoid.RoutingOption.nudgeSharedPathsWithCommonEndPoint,
      !bundleCommonPorts,
    )
    router.setRoutingOption(
      avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments,
      routingConfig.nudgeTouchingColinear,
    )
    router.setRoutingOption(
      avoid.RoutingOption.performUnifyingNudgingPreprocessingStep,
      routingConfig.unifyingNudging,
    )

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

    const connectors = schema.refs.map((ref) => {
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

    recordProbe({
      name: 'libavoid.router-setup',
      ms: performance.now() - setupStartedAt,
    })
    measure('libavoid.process-transaction', () => {
      router.processTransaction()
    })

    return measure('libavoid.read-routes', () =>
      connectors.map(({ refId, connector }) => {
        const points = simplifyPolyline(
          connector.displayRoute().map((point) => ({ x: point.x, y: point.y })),
        )
        return {
          refId,
          points,
          isValid: connector.hasValidRoute() ? isOrthogonal(points) : false,
        }
      }),
    )
  } finally {
    measure('libavoid.router-delete', () => {
      router.delete()
    })
  }
}

function isOrthogonal(points: Point[]) {
  return getSegments(points).every((segment) => isAxisAligned(segment))
}
