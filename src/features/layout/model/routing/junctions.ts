import {
  geometryTolerance,
  getSegmentLength,
  type Point,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { edgeDrawing, type RoutedEdge } from './model'
import { getPortsByEdge } from './ports'
import { getCommonPrefix } from './prefix'

export interface Split {
  port: string
  point: Point
  direction: Point
  length: number
  dot: Point
}

interface GetJunctionsInput {
  schema: Schema
  edges: RoutedEdge[]
}

export function getJunctions({ schema, edges }: GetJunctionsInput) {
  const dotsByKey = new Map<string, Point>()
  const splits = getSplits({
    portsByEdge: getPortsByEdge({ schema, edges }),
    pointsByEdge: edges.map(({ points }) => points),
  })
  for (const { dot } of splits) {
    const key = getPointKey(dot)
    if (!dotsByKey.has(key)) dotsByKey.set(key, dot)
  }
  return [...dotsByKey.values()]
}

interface GetSplitsInput {
  portsByEdge: string[][]
  pointsByEdge: Point[][]
  ports?: Set<string> | undefined
}

export function getSplits({
  portsByEdge,
  pointsByEdge,
  ports,
}: GetSplitsInput) {
  const pathsByPort = new Map<string, Point[][]>()
  portsByEdge.forEach((edgePorts, index) => {
    const points = pointsByEdge[index]
    if (points === undefined) return
    edgePorts.forEach((port, end) => {
      if (ports?.has(port) === false) return
      const path = end === 0 ? points : points.toReversed()
      pathsByPort.set(port, [...(pathsByPort.get(port) ?? []), path])
    })
  })

  const splitsByKey = new Map<string, Split>()
  for (const [port, paths] of pathsByPort)
    paths.forEach((path, index) => {
      for (const other of paths.slice(index + 1)) {
        const split = getSplit({ port, first: path, second: other })
        if (split === undefined) continue
        const key = `${port}:${getPointKey(split.point)}`
        if (!splitsByKey.has(key)) splitsByKey.set(key, split)
      }
    })
  return [...splitsByKey.values()]
}

function getPointKey({ x, y }: Point) {
  return `${Math.round(x)},${Math.round(y)}`
}

interface GetSplitInput {
  port: string
  first: Point[]
  second: Point[]
}

function getSplit({ port, first, second }: GetSplitInput): Split | undefined {
  const start = first[0]
  const prefix = getCommonPrefix({ first, second })
  if (start === undefined || prefix?.isSplit !== true) return undefined

  const { end, direction, reachedIndexes, length } = prefix
  if (getSegmentLength({ a: start, b: end }) < geometryTolerance)
    return undefined
  const pullBack = Math.max(
    ...[first, second].map((path, index) =>
      getCornerRadiusAt({ path, index: reachedIndexes[index] ?? 0, at: end }),
    ),
  )
  return {
    port,
    point: end,
    direction,
    length,
    dot: {
      x: end.x - direction.x * pullBack,
      y: end.y - direction.y * pullBack,
    },
  }
}

interface GetCornerRadiusAtInput {
  path: Point[]
  index: number
  at: Point
}

function getCornerRadiusAt({ path, index, at }: GetCornerRadiusAtInput) {
  const corner = path[index]
  const previous = path[index - 1]
  const next = path[index + 1]
  if (corner === undefined || previous === undefined || next === undefined)
    return 0
  if (getSegmentLength({ a: corner, b: at }) >= geometryTolerance) return 0
  return Math.min(
    edgeDrawing.cornerRadius,
    getSegmentLength({ a: previous, b: corner }) / 2,
    getSegmentLength({ a: corner, b: next }) / 2,
  )
}
