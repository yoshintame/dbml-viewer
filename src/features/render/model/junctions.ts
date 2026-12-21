import {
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
  const otherStart = second[0]
  if (start === undefined || otherStart === undefined) return undefined
  if (getSegmentLength({ a: start, b: otherStart }) >= tolerance)
    return undefined

  const cursors = [
    { path: first, next: 1 },
    { path: second, next: 1 },
  ]
  let at = start
  let travelled: Point = { x: 0, y: 0 }
  for (;;) {
    const targets = cursors.map(({ path, next }) => path[next])
    const [target, otherTarget] = targets
    if (target === undefined || otherTarget === undefined) return undefined
    const direction = getDirection(at, target)
    if (!isSameDirection(direction, getDirection(at, otherTarget))) break
    const step = Math.min(
      getSegmentLength({ a: at, b: target }),
      getSegmentLength({ a: at, b: otherTarget }),
    )
    at = { x: at.x + direction.x * step, y: at.y + direction.y * step }
    if (step >= tolerance) travelled = direction
    for (const cursor of cursors) {
      const reached = cursor.path[cursor.next]
      if (
        reached !== undefined
          ? getSegmentLength({ a: at, b: reached }) < tolerance
          : false
      )
        cursor.next += 1
    }
  }

  if (getSegmentLength({ a: start, b: at }) < tolerance) return undefined
  const pullBack = Math.max(
    ...cursors.map(({ path, next }) =>
      getCornerRadiusAt({ path, index: next - 1, at, cornerRadius }),
    ),
  )
  return { x: at.x - travelled.x * pullBack, y: at.y - travelled.y * pullBack }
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

function getDirection(from: Point, to: Point): Point {
  const length = getSegmentLength({ a: from, b: to })
  return length < tolerance
    ? { x: 0, y: 0 }
    : { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

function isSameDirection(first: Point, second: Point) {
  return getSegmentLength({ a: first, b: second }) < 1e-6
}
