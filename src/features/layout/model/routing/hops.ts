import {
  Axis,
  type AxisSegment,
  geometryTolerance,
  getAxisSegments,
  getPointKey,
  getSegments,
  type Point,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { edgeDrawing, type RoutedEdge } from './model'
import { getPortsByEdge, haveCommonPort } from './ports'

const hopClearance = edgeDrawing.cornerRadius + 2 * edgeDrawing.hopRadius
const hopFit = edgeDrawing.cornerRadius + edgeDrawing.hopRadius

export interface Hop {
  low: number
  high: number
}

export type HopsBySegment = Map<number, Hop[]>

export interface Crossing {
  point: Point
  segments: AxisSegment[]
  passesStraight: boolean
}

interface GetHopsInput {
  schema: Schema
  edges: RoutedEdge[]
}

export function getHops({ schema, edges }: GetHopsInput): HopsBySegment[] {
  const { crossings } = getCrossings({
    portsByEdge: getPortsByEdge({ schema, edges }),
    ...getAxisSegments(edges.map((edge) => getSegments(edge.points))),
  })
  const crossingsBySegment = edges.map(() => new Map<number, number[]>())
  for (const crossing of crossings)
    for (const segment of getHoppingSegments(crossing)) {
      const at =
        segment.axis === Axis.Horizontal ? crossing.point.x : crossing.point.y
      const atBySegment = crossingsBySegment[segment.edgeIndex]
      atBySegment?.set(segment.segmentIndex, [
        ...(atBySegment.get(segment.segmentIndex) ?? []),
        at,
      ])
    }

  return crossingsBySegment.map(
    (atBySegment) =>
      new Map(
        [...atBySegment].map(([segmentIndex, ats]) => [
          segmentIndex,
          mergeHops(ats),
        ]),
      ),
  )
}

interface GetCrossingsInput {
  portsByEdge: string[][]
  horizontal: AxisSegment[]
  vertical: AxisSegment[]
}

export function getCrossings({
  portsByEdge,
  horizontal,
  vertical,
}: GetCrossingsInput) {
  const crossingsByKey = new Map<string, Crossing>()
  const pointsByKey = new Map<string, Point>()
  for (const h of horizontal)
    for (const v of vertical) {
      if (h.edgeIndex === v.edgeIndex) continue
      const point = { x: v.fixed, y: h.fixed }
      const clearances = [
        getClearance({ segment: h, at: point.x }),
        getClearance({ segment: v, at: point.y }),
      ]
      if (!clearances.every((clearance) => clearance > geometryTolerance))
        continue
      const key = getPointKey(point)
      if (!pointsByKey.has(key)) pointsByKey.set(key, point)
      if (haveCommonPort(portsByEdge[h.edgeIndex], portsByEdge[v.edgeIndex]))
        continue
      const crossing = crossingsByKey.get(key) ?? {
        point,
        segments: [],
        passesStraight: false,
      }
      for (const segment of [h, v])
        if (!crossing.segments.includes(segment))
          crossing.segments.push(segment)
      if (
        clearances.every((clearance) => clearance >= edgeDrawing.cornerRadius)
      )
        crossing.passesStraight = true
      crossingsByKey.set(key, crossing)
    }
  return {
    crossings: [...crossingsByKey.values()],
    points: [...pointsByKey.values()],
  }
}

export function hasHop(crossing: Crossing) {
  return getHoppingSegments(crossing).length > 0
}

function getHoppingSegments({ point, segments, passesStraight }: Crossing) {
  if (!passesStraight) return []
  const [horizontal, vertical] = [Axis.Horizontal, Axis.Vertical].map(
    (axis) => {
      const at = axis === Axis.Horizontal ? point.x : point.y
      const members = segments.filter((segment) => segment.axis === axis)
      const clear = members.filter(
        (segment) => getClearance({ segment, at }) >= hopClearance,
      )
      const canTake =
        clear.length > 0
          ? members.every((segment) => getClearance({ segment, at }) >= hopFit)
          : false
      return { members, clear, canTake }
    },
  )
  if (horizontal === undefined || vertical === undefined) return []
  return horizontal.canTake
    ? horizontal.members
    : vertical.canTake
      ? vertical.members
      : horizontal.clear.length > 0
        ? horizontal.clear
        : vertical.clear
}

interface GetClearanceInput {
  segment: AxisSegment
  at: number
}

function getClearance({ segment, at }: GetClearanceInput) {
  return Math.min(at - segment.start, segment.end - at)
}

function mergeHops(ats: number[]) {
  const hops: Hop[] = []
  for (const at of ats.toSorted((a, b) => a - b)) {
    const last = hops.at(-1)
    if (last !== undefined && at - last.high < 3 * edgeDrawing.hopRadius)
      last.high = at
    else hops.push({ low: at, high: at })
  }
  return hops
}
