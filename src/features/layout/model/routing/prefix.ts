import {
  geometryTolerance,
  getSegmentLength,
  type Point,
} from '#src/features/layout/model/geometry/index'

interface CommonPrefix {
  end: Point
  length: number
  direction: Point
  reachedIndexes: number[]
  isSplit: boolean
}

interface GetCommonPrefixInput {
  first: Point[]
  second: Point[]
}

export function getCommonPrefix({
  first,
  second,
}: GetCommonPrefixInput): CommonPrefix | undefined {
  const start = first[0]
  const otherStart = second[0]
  if (start === undefined || otherStart === undefined) return undefined
  if (getSegmentLength({ a: start, b: otherStart }) >= geometryTolerance)
    return undefined

  const cursors = [
    { path: first, next: 1 },
    { path: second, next: 1 },
  ]
  let at = start
  let length = 0
  let direction: Point = { x: 0, y: 0 }
  let isSplit = false
  for (;;) {
    const [target, otherTarget] = cursors.map(({ path, next }) => path[next])
    if (target === undefined || otherTarget === undefined) break
    const step = getDirection(at, target)
    if (!isSameDirection(step, getDirection(at, otherTarget))) {
      isSplit = true
      break
    }
    const stepLength = Math.min(
      getSegmentLength({ a: at, b: target }),
      getSegmentLength({ a: at, b: otherTarget }),
    )
    at = { x: at.x + step.x * stepLength, y: at.y + step.y * stepLength }
    length += stepLength
    if (stepLength >= geometryTolerance) direction = step
    for (const cursor of cursors) {
      const reached = cursor.path[cursor.next]
      if (
        reached !== undefined
          ? getSegmentLength({ a: at, b: reached }) < geometryTolerance
          : false
      )
        cursor.next += 1
    }
  }

  return {
    end: at,
    length,
    direction,
    reachedIndexes: cursors.map(({ next }) => next - 1),
    isSplit,
  }
}

function getDirection(from: Point, to: Point): Point {
  const length = getSegmentLength({ a: from, b: to })
  return length < geometryTolerance
    ? { x: 0, y: 0 }
    : { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

function isSameDirection(first: Point, second: Point) {
  return getSegmentLength({ a: first, b: second }) < 1e-6
}
