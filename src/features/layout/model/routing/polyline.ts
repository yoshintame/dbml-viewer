import {
  isCollinear,
  isSamePoint,
  type Point,
} from '#src/features/layout/model/geometry/index'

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
