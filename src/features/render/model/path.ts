import { getSegmentLength, type Point } from '#src/features/layout/index'

import type { Hop, HopsBySegment } from './bridges'
import { formatNumber } from './format'

interface GetRoundedPathInput {
  points: Point[]
  radius: number
  hopsBySegment?: HopsBySegment
  hopRadius?: number
}

export function getRoundedPath({
  points,
  radius,
  hopsBySegment = new Map(),
  hopRadius = 0,
}: GetRoundedPathInput) {
  const [first, ...rest] = points
  const last = rest.at(-1)
  if (first === undefined || last === undefined) return ''

  const corners = points.slice(1, -1).map((corner, index) => {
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
  const segments = points.slice(1).map((end, index) => {
    const start = points[index] ?? end
    const hops = getHopCommands({
      start,
      end,
      hops: hopsBySegment.get(index) ?? [],
      hopRadius,
    })
    return [...hops, ...(corners[index] ?? [])]
  })

  return [
    `M ${formatPoint(first)}`,
    ...segments.flat(),
    `L ${formatPoint(last)}`,
  ].join(' ')
}

interface GetHopCommandsInput {
  start: Point
  end: Point
  hops: Hop[]
  hopRadius: number
}

function getHopCommands({ start, end, hops, hopRadius }: GetHopCommandsInput) {
  const isVertical = start.x === end.x
  const [from, to] = isVertical ? [start.y, end.y] : [start.x, end.x]
  const isForward = to >= from
  const ordered = isForward ? hops : hops.toReversed()
  const getPoint = (along: number) =>
    isVertical ? { x: start.x, y: along } : { x: along, y: start.y }
  return ordered.flatMap(({ low, high }) => {
    const hopStart = isForward ? low - hopRadius : high + hopRadius
    const hopEnd = isForward ? high + hopRadius : low - hopRadius
    const radiusAlong = (high - low) / 2 + hopRadius
    const [radiusX, radiusY] = isVertical
      ? [hopRadius, radiusAlong]
      : [radiusAlong, hopRadius]
    return [
      `L ${formatPoint(getPoint(hopStart))}`,
      `A ${formatNumber(radiusX)} ${formatNumber(radiusY)} 0 0 ${isForward ? 1 : 0} ${formatPoint(getPoint(hopEnd))}`,
    ]
  })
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
