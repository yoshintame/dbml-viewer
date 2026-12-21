import {
  getCommonPrefix,
  getPortsByEdge,
  getSegmentLength,
  type Point,
  type RoutedEdge,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

const tolerance = 1

interface GetJunctionsInput {
  schema: Schema
  edges: RoutedEdge[]
  cornerRadius: number
}

export function getJunctions({
  schema,
  edges,
  cornerRadius,
}: GetJunctionsInput) {
  const portsByEdge = getPortsByEdge({ schema, edges })
  const pathsByPort = new Map<string, Point[][]>()
  edges.forEach((edge, index) => {
    portsByEdge[index]?.forEach((port, end) => {
      const path = end === 0 ? edge.points : edge.points.toReversed()
      pathsByPort.set(port, [...(pathsByPort.get(port) ?? []), path])
    })
  })

  const junctionsByKey = new Map<string, Point>()
  for (const paths of pathsByPort.values())
    paths.forEach((path, index) => {
      for (const other of paths.slice(index + 1)) {
        const junction = getSplitPoint({
          first: path,
          second: other,
          cornerRadius,
        })
        if (junction === undefined) continue
        const key = `${Math.round(junction.x)},${Math.round(junction.y)}`
        if (!junctionsByKey.has(key)) junctionsByKey.set(key, junction)
      }
    })
  return [...junctionsByKey.values()]
}

interface GetSplitPointInput {
  first: Point[]
  second: Point[]
  cornerRadius: number
}

function getSplitPoint({ first, second, cornerRadius }: GetSplitPointInput) {
  const start = first[0]
  const prefix = getCommonPrefix({ first, second })
  if (start === undefined || prefix?.isSplit !== true) return undefined

  const { end, direction, reachedIndexes } = prefix
  if (getSegmentLength({ a: start, b: end }) < tolerance) return undefined
  const pullBack = Math.max(
    ...[first, second].map((path, index) =>
      getCornerRadiusAt({
        path,
        index: reachedIndexes[index] ?? 0,
        at: end,
        cornerRadius,
      }),
    ),
  )
  return {
    x: end.x - direction.x * pullBack,
    y: end.y - direction.y * pullBack,
  }
}

interface GetCornerRadiusAtInput {
  path: Point[]
  index: number
  at: Point
  cornerRadius: number
}

function getCornerRadiusAt({
  path,
  index,
  at,
  cornerRadius,
}: GetCornerRadiusAtInput) {
  const corner = path[index]
  const previous = path[index - 1]
  const next = path[index + 1]
  if (corner === undefined || previous === undefined || next === undefined)
    return 0
  if (getSegmentLength({ a: corner, b: at }) >= tolerance) return 0
  return Math.min(
    cornerRadius,
    getSegmentLength({ a: previous, b: corner }) / 2,
    getSegmentLength({ a: corner, b: next }) / 2,
  )
}
