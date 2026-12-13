import type { Point, Rect } from '#src/geometry/index'

export interface Segment {
  a: Point
  b: Point
}

export const geometryTolerance = 1

export function getSegments(points: Point[]): Segment[] {
  return points.slice(1).flatMap((b, index) => {
    const a = points[index]
    return a === undefined ? [] : [{ a, b }]
  })
}

export function getSegmentLength({ a, b }: Segment) {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function isHorizontal({ a, b }: Segment) {
  return Math.abs(a.y - b.y) < geometryTolerance
}

export function isVertical({ a, b }: Segment) {
  return Math.abs(a.x - b.x) < geometryTolerance
}

export function doesSegmentEnterRect(segment: Segment, rect: Rect) {
  const dx = segment.b.x - segment.a.x
  const dy = segment.b.y - segment.a.y
  const left = rect.x + geometryTolerance
  const right = rect.x + rect.width - geometryTolerance
  const top = rect.y + geometryTolerance
  const bottom = rect.y + rect.height - geometryTolerance
  let low = 0
  let high = 1

  const clip = (direction: number, distance: number) => {
    if (direction === 0) return distance > 0
    const ratio = distance / direction
    if (direction < 0) low = Math.max(low, ratio)
    else high = Math.min(high, ratio)
    return low < high
  }

  const inside = [
    () => clip(-dx, segment.a.x - left),
    () => clip(dx, right - segment.a.x),
    () => clip(-dy, segment.a.y - top),
    () => clip(dy, bottom - segment.a.y),
  ].every((step) => step())
  return inside ? high - low > 1e-9 : false
}

export function getCrossingPoint(
  first: Segment,
  second: Segment,
): Point | undefined {
  const horizontal = isHorizontal(first)
    ? first
    : isHorizontal(second)
      ? second
      : undefined
  const vertical = isVertical(first)
    ? first
    : isVertical(second)
      ? second
      : undefined
  if (horizontal === undefined || vertical === undefined) return undefined
  if (horizontal === vertical) return undefined

  const x = vertical.a.x
  const y = horizontal.a.y
  const isInsideHorizontal = isStrictlyBetween(
    x,
    horizontal.a.x,
    horizontal.b.x,
  )
  const isInsideVertical = isStrictlyBetween(y, vertical.a.y, vertical.b.y)
  return isInsideHorizontal
    ? isInsideVertical
      ? { x, y }
      : undefined
    : undefined
}

export function getCollinearOverlap(
  first: Segment,
  second: Segment,
): Segment | undefined {
  const bothHorizontal = isHorizontal(first) ? isHorizontal(second) : false
  const bothVertical = isVertical(first) ? isVertical(second) : false

  if (bothHorizontal) {
    if (Math.abs(first.a.y - second.a.y) >= geometryTolerance) return undefined
    const start = Math.max(
      Math.min(first.a.x, first.b.x),
      Math.min(second.a.x, second.b.x),
    )
    const end = Math.min(
      Math.max(first.a.x, first.b.x),
      Math.max(second.a.x, second.b.x),
    )
    return end - start > geometryTolerance
      ? { a: { x: start, y: first.a.y }, b: { x: end, y: first.a.y } }
      : undefined
  }

  if (bothVertical) {
    if (Math.abs(first.a.x - second.a.x) >= geometryTolerance) return undefined
    const start = Math.max(
      Math.min(first.a.y, first.b.y),
      Math.min(second.a.y, second.b.y),
    )
    const end = Math.min(
      Math.max(first.a.y, first.b.y),
      Math.max(second.a.y, second.b.y),
    )
    return end - start > geometryTolerance
      ? { a: { x: first.a.x, y: start }, b: { x: first.a.x, y: end } }
      : undefined
  }

  return undefined
}

export function isPointOnSegment(point: Point, { a, b }: Segment) {
  const withinX =
    point.x >= Math.min(a.x, b.x) - geometryTolerance
      ? point.x <= Math.max(a.x, b.x) + geometryTolerance
      : false
  const withinY =
    point.y >= Math.min(a.y, b.y) - geometryTolerance
      ? point.y <= Math.max(a.y, b.y) + geometryTolerance
      : false
  const cross = (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)
  const length = Math.max(getSegmentLength({ a, b }), 1)
  return withinX
    ? withinY
      ? Math.abs(cross) / length < geometryTolerance
      : false
    : false
}

export function isSamePoint(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y) < geometryTolerance
}

function isStrictlyBetween(value: number, a: number, b: number) {
  return value > Math.min(a, b) + geometryTolerance
    ? value < Math.max(a, b) - geometryTolerance
    : false
}
