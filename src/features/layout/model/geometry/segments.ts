import type { Point, Rect } from './model'

export interface Segment {
  a: Point
  b: Point
}

export const geometryTolerance = 1

export enum Axis {
  Horizontal = 'horizontal',
  Vertical = 'vertical',
}

export function getSegments(points: Point[]): Segment[] {
  return points.slice(1).flatMap((b, index) => {
    const a = points[index]
    return a === undefined ? [] : [{ a, b }]
  })
}

export function getSegmentLength({ a, b }: Segment) {
  return Math.hypot(b.x - a.x, b.y - a.y)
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

export function getPointKey({ x, y }: Point) {
  return `${Math.round(x)},${Math.round(y)}`
}

export function isSamePoint(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y) < geometryTolerance
}

export function isCollinear(a: Point, b: Point, c: Point) {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return (
    Math.abs(cross) / Math.max(getSegmentLength({ a, b: c }), 1) <
    geometryTolerance
  )
}

function isHorizontal({ a, b }: Segment) {
  return Math.abs(a.y - b.y) < geometryTolerance
}

function isVertical({ a, b }: Segment) {
  return Math.abs(a.x - b.x) < geometryTolerance
}

export function isAxisAligned(segment: Segment) {
  return isHorizontal(segment) ? true : isVertical(segment)
}

export function getSegmentAxis(segment: Segment) {
  const horizontal = isHorizontal(segment)
  if (horizontal === isVertical(segment)) return undefined
  return horizontal ? Axis.Horizontal : Axis.Vertical
}

export interface AxisSegment {
  edgeIndex: number
  segmentIndex: number
  axis: Axis
  fixed: number
  start: number
  end: number
}

export function getAxisSegments(segmentsByEdge: Segment[][]) {
  const horizontal: AxisSegment[] = []
  const vertical: AxisSegment[] = []
  segmentsByEdge.forEach((segments, edgeIndex) => {
    segments.forEach((segment, segmentIndex) => {
      const { a, b } = segment
      if (isHorizontal(segment))
        horizontal.push({
          edgeIndex,
          segmentIndex,
          axis: Axis.Horizontal,
          fixed: a.y,
          start: Math.min(a.x, b.x),
          end: Math.max(a.x, b.x),
        })
      else if (isVertical(segment))
        vertical.push({
          edgeIndex,
          segmentIndex,
          axis: Axis.Vertical,
          fixed: a.x,
          start: Math.min(a.y, b.y),
          end: Math.max(a.y, b.y),
        })
    })
  })
  return { horizontal, vertical }
}
