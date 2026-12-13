import type { Point } from '#src/geometry/index'

export function simplifyPolyline(points: Point[]) {
  const deduplicated = points.filter((point, index) => {
    const previous = points[index - 1]
    return previous === undefined ? true : !isSamePoint(previous, point)
  })

  return deduplicated.filter((point, index) => {
    const previous = deduplicated[index - 1]
    const next = deduplicated[index + 1]
    if (previous === undefined || next === undefined) return true
    return !isCollinear(previous, point, next)
  })
}

const epsilon = 0.5

function isSamePoint(a: Point, b: Point) {
  return Math.abs(a.x - b.x) < epsilon ? Math.abs(a.y - b.y) < epsilon : false
}

function isCollinear(a: Point, b: Point, c: Point) {
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  return Math.abs(cross) < epsilon
}
