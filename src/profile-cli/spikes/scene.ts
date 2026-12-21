import type { Avoid } from 'libavoid-js'

import {
  applyRouterSettings,
  defaultRouterSettings,
  getObstacleRect,
} from '#src/adapters/libavoid/index'
import {
  getEndAnchors,
  getEndOffset,
  getTableRects,
  type Positions,
  type Rect,
} from '#src/features/layout/index'
import {
  getRefEndKey,
  type RefEnd,
  type Schema,
} from '#src/features/schema/index'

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
  const anchors = getEndAnchors(schema)

  function getEnd(end: RefEnd) {
    const shapeIndex = shapeIndexByTable.get(end.tableId)
    const rect = rectsByTable.get(end.tableId)
    if (shapeIndex === undefined || rect === undefined)
      throw new Error(`Unknown table ${end.tableId}`)
    const key = getRefEndKey(end)
    const existing = classIdByPort.get(key)
    if (existing !== undefined) return { shapeIndex, classId: existing }
    const classId = classIdByPort.size + 1
    const y = getEndOffset({ anchors, end }) / rect.height
    for (const side of [PinSide.Left, PinSide.Right])
      pins.push({ shapeIndex, classId, y, side })
    classIdByPort.set(key, classId)
    return { shapeIndex, classId }
  }

  const connectors = schema.refs.map((ref) => ({
    source: getEnd(ref.source),
    target: getEnd(ref.target),
  }))

  return {
    rects: tableIds.flatMap((tableId) => {
      const rect = rectsByTable.get(tableId)
      return rect === undefined
        ? []
        : [
            getObstacleRect({
              rect,
              pinOffset: defaultRouterSettings.pinOffset,
            }),
          ]
    }),
    pins,
    connectors,
  }
}

export function serializeRoutingScene(scene: RoutingScene) {
  const settings = defaultRouterSettings
  return [
    `P ${settings.shapeBufferDistance} ${settings.idealNudgingDistance} ${settings.segmentPenalty} ${settings.crossingPenalty} ${settings.sharedPathPenalty} ${Number(settings.nudgeShapeSegments)} ${Number(settings.nudgeTouchingColinear)} ${Number(settings.unifyingNudging)}`,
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
    applyRouterSettings({
      avoid,
      router,
      settings: { ...defaultRouterSettings, nudgeCommonEndPoint },
    })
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
