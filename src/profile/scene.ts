import type { Avoid } from 'libavoid-js'

import {
  getFieldRowOffset,
  getTableRects,
  type Positions,
  type Rect,
} from '#src/geometry/index'
import { routingConfig } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

enum PinSide {
  Left = 'L',
  Right = 'R',
}

interface ScenePin {
  shapeIndex: number
  classId: number
  y: number
  side: PinSide
}

interface SceneConnector {
  source: { shapeIndex: number; classId: number }
  target: { shapeIndex: number; classId: number }
}

export interface RoutingScene {
  rects: Rect[]
  pins: ScenePin[]
  connectors: SceneConnector[]
}

interface GetRoutingSceneInput {
  schema: Schema
  positions: Positions
}

export function getRoutingScene({
  schema,
  positions,
}: GetRoutingSceneInput): RoutingScene {
  const rectsByTable = getTableRects({ schema, positions })
  const tableIds = [...rectsByTable.keys()]
  const shapeIndexByTable = new Map(
    tableIds.map((tableId, index) => [tableId, index]),
  )
  const pins: ScenePin[] = []
  const classIdByPort = new Map<string, number>()

  function getEnd(tableId: string, fieldIndex: number) {
    const shapeIndex = shapeIndexByTable.get(tableId)
    const rect = rectsByTable.get(tableId)
    if (shapeIndex === undefined || rect === undefined)
      throw new Error(`Unknown table ${tableId}`)
    const key = `${tableId}#${fieldIndex}`
    const existing = classIdByPort.get(key)
    if (existing !== undefined) return { shapeIndex, classId: existing }
    const classId = classIdByPort.size + 1
    const y = getFieldRowOffset(fieldIndex) / rect.height
    for (const side of [PinSide.Left, PinSide.Right])
      pins.push({ shapeIndex, classId, y, side })
    classIdByPort.set(key, classId)
    return { shapeIndex, classId }
  }

  const connectors = schema.refs.map((ref) => ({
    source: getEnd(ref.source.tableId, ref.source.fieldIndex),
    target: getEnd(ref.target.tableId, ref.target.fieldIndex),
  }))

  return {
    rects: tableIds.flatMap((tableId) => {
      const rect = rectsByTable.get(tableId)
      return rect === undefined ? [] : [rect]
    }),
    pins,
    connectors,
  }
}

export function serializeRoutingScene(scene: RoutingScene) {
  return [
    `P ${routingConfig.shapeBufferDistance} ${routingConfig.idealNudgingDistance} ${routingConfig.segmentPenalty} ${routingConfig.crossingPenalty} ${routingConfig.sharedPathPenalty} ${Number(routingConfig.nudgeShapeSegments)} ${Number(routingConfig.nudgeTouchingColinear)} ${Number(routingConfig.unifyingNudging)}`,
    ...scene.rects.map(
      (rect) => `S ${rect.x} ${rect.y} ${rect.width} ${rect.height}`,
    ),
    ...scene.pins.map(
      (pin) => `I ${pin.shapeIndex} ${pin.classId} ${pin.y} ${pin.side}`,
    ),
    ...scene.connectors.map(
      ({ source, target }) =>
        `C ${source.shapeIndex} ${source.classId} ${target.shapeIndex} ${target.classId}`,
    ),
    '',
  ].join('\n')
}

interface TimeWasmRoutingInput {
  avoid: Avoid
  scene: RoutingScene
  repeat: number
  nudgeCommonEndPoint: boolean
}

export interface RoutingTiming {
  setupMs: number[]
  processMs: number[]
  readMs: number[]
  deleteMs: number[]
  points: number
}

export function timeWasmRouting({
  avoid,
  scene,
  repeat,
  nudgeCommonEndPoint,
}: TimeWasmRoutingInput): RoutingTiming {
  const timing: RoutingTiming = {
    setupMs: [],
    processMs: [],
    readMs: [],
    deleteMs: [],
    points: 0,
  }

  for (let run = 0; run < repeat; run += 1) {
    const setupAt = performance.now()
    const router = new avoid.Router(avoid.RouterFlag.OrthogonalRouting)
    router.setRoutingParameter(
      avoid.RoutingParameter.shapeBufferDistance,
      routingConfig.shapeBufferDistance,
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
      nudgeCommonEndPoint,
    )
    router.setRoutingOption(
      avoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments,
      routingConfig.nudgeTouchingColinear,
    )
    router.setRoutingOption(
      avoid.RoutingOption.performUnifyingNudgingPreprocessingStep,
      routingConfig.unifyingNudging,
    )
    const shapes = scene.rects.map((rect) => router.addShape(rect))
    for (const pin of scene.pins) {
      const shapePin = shapes[pin.shapeIndex]?.addPin({
        classId: pin.classId,
        x: pin.side === PinSide.Left ? 0 : 1,
        y: pin.y,
        proportional: true,
        directions:
          pin.side === PinSide.Left
            ? avoid.ConnDirFlag.ConnDirLeft
            : avoid.ConnDirFlag.ConnDirRight,
      })
      shapePin?.setExclusive(false)
    }
    const connectors = scene.connectors.flatMap(({ source, target }) => {
      const sourceShape = shapes[source.shapeIndex]
      const targetShape = shapes[target.shapeIndex]
      return sourceShape === undefined || targetShape === undefined
        ? []
        : [
            router.addConnector(
              { shape: sourceShape, pin: source.classId },
              { shape: targetShape, pin: target.classId },
            ),
          ]
    })
    const processAt = performance.now()
    router.processTransaction()
    const readAt = performance.now()
    const points = connectors.reduce(
      (sum, connector) => sum + connector.displayRoute().length,
      0,
    )
    const deleteAt = performance.now()
    router.delete()
    const doneAt = performance.now()

    timing.setupMs.push(processAt - setupAt)
    timing.processMs.push(readAt - processAt)
    timing.readMs.push(deleteAt - readAt)
    timing.deleteMs.push(doneAt - deleteAt)
    timing.points = points
  }

  return timing
}
