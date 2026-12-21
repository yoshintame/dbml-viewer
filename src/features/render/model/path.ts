import { getSegmentLength, type Point } from '#src/features/layout/index'

import { formatNumber } from './format'

interface GetRoundedPathInput {
  points: Point[]
  radius: number
}

export function getRoundedPath({ points, radius }: GetRoundedPathInput) {
  const [first, ...rest] = points
  const last = rest.at(-1)
  if (first === undefined || last === undefined) return ''

  const corners = points.slice(1, -1).flatMap((corner, index) => {
    const previous = points[index]
    const next = points[index + 2]
    if (previous === undefined || next === undefined) return []
    const cornerRadius = Math.min(
      radius,
      getSegmentLength({ a: previous, b: corner }) / 2,
      getSegmentLength({ a: corner, b: next }) / 2,
    )
    const entry = moveTowards({
      from: corner,
      to: previous,
      distance: cornerRadius,
    })
    const exit = moveTowards({ from: corner, to: next, distance: cornerRadius })
    return [
      `L ${formatPoint(entry)}`,
      `Q ${formatPoint(corner)} ${formatPoint(exit)}`,
    ]
  })

  return [`M ${formatPoint(first)}`, ...corners, `L ${formatPoint(last)}`].join(
    ' ',
  )
}

interface MoveTowardsInput {
  from: Point
  to: Point
  distance: number
}

function moveTowards({ from, to, distance }: MoveTowardsInput): Point {
  const length = getSegmentLength({ a: from, b: to })
  if (length === 0) return from
  const ratio = distance / length
  return {
    x: from.x + (to.x - from.x) * ratio,
    y: from.y + (to.y - from.y) * ratio,
  }
}

function formatPoint({ x, y }: Point) {
  return `${formatNumber(x)} ${formatNumber(y)}`
}
