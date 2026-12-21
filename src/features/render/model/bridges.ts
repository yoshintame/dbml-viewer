import {
  type AxisSegment,
  getAxisSegments,
  getPortsByEdge,
  getSegments,
  haveCommonPort,
  type RoutedEdge,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

const touchTolerance = 1

export interface Hop {
  low: number
  high: number
}

export type HopsBySegment = Map<number, Hop[]>

interface GetBridgesInput {
  schema: Schema
  edges: RoutedEdge[]
  hopRadius: number
  clearance: number
  bendRadius: number
}

export function getBridges({
  schema,
  edges,
  hopRadius,
  clearance,
  bendRadius,
}: GetBridgesInput): HopsBySegment[] {
  const portsByEdge = getPortsByEdge({ schema, edges })
  const { horizontal, vertical } = getAxisSegments(
    edges.map((edge) => getSegments(edge.points)),
  )
  const crossingsByPoint = new Map<string, Crossing>()

  for (const h of horizontal)
    for (const v of vertical) {
      if (h.edgeIndex === v.edgeIndex) continue
      const ends = [
        { at: v.fixed, segment: h },
        { at: h.fixed, segment: v },
      ]
      const doTouch = ends.every(({ at, segment }) =>
        isClearOfEnds({ at, segment, clearance: -touchTolerance }),
      )
      if (!doTouch) continue
      if (haveCommonPort(portsByEdge[h.edgeIndex], portsByEdge[v.edgeIndex]))
        continue
      const key = `${Math.round(v.fixed)},${Math.round(h.fixed)}`
      const crossing = crossingsByPoint.get(key) ?? {
        x: v.fixed,
        y: h.fixed,
        horizontal: new Set<AxisSegment>(),
        vertical: new Set<AxisSegment>(),
        passesStraight: false,
      }
      crossing.horizontal.add(h)
      crossing.vertical.add(v)
      if (
        ends.every(({ at, segment }) =>
          isClearOfEnds({ at, segment, clearance: bendRadius }),
        )
      )
        crossing.passesStraight = true
      crossingsByPoint.set(key, crossing)
    }

  const crossingsBySegment = edges.map(() => new Map<number, number[]>())
  for (const crossing of crossingsByPoint.values()) {
    if (!crossing.passesStraight) continue
    const hops = getHoppingSegments({
      crossing,
      clearance,
      fit: bendRadius + hopRadius,
    })
    for (const { segment, at } of hops) {
      const crossings = crossingsBySegment[segment.edgeIndex]
      crossings?.set(segment.segmentIndex, [
        ...(crossings.get(segment.segmentIndex) ?? []),
        at,
      ])
    }
  }

  return crossingsBySegment.map(
    (crossings) =>
      new Map(
        [...crossings].map(([segmentIndex, xs]) => [
          segmentIndex,
          mergeHops({ xs, hopRadius }),
        ]),
      ),
  )
}

interface Crossing {
  x: number
  y: number
  horizontal: Set<AxisSegment>
  vertical: Set<AxisSegment>
  passesStraight: boolean
}

interface GetHoppingSegmentsInput {
  crossing: Crossing
  clearance: number
  fit: number
}

function getHoppingSegments({
  crossing,
  clearance,
  fit,
}: GetHoppingSegmentsInput) {
  const [horizontal, vertical] = [
    { segments: crossing.horizontal, at: crossing.x },
    { segments: crossing.vertical, at: crossing.y },
  ].map(({ segments, at }) => {
    const members = [...segments].map((segment) => ({ segment, at }))
    const clear = members.filter(({ segment }) =>
      isClearOfEnds({ at, segment, clearance }),
    )
    const canTake =
      clear.length > 0
        ? members.every(({ segment }) =>
            isClearOfEnds({ at, segment, clearance: fit }),
          )
        : false
    return { members, clear, canTake }
  })
  if (horizontal === undefined || vertical === undefined) return []
  if (horizontal.canTake) return horizontal.members
  if (vertical.canTake) return vertical.members
  return horizontal.clear.length > 0 ? horizontal.clear : vertical.clear
}

interface IsClearOfEndsInput {
  at: number
  segment: AxisSegment
  clearance: number
}

function isClearOfEnds({ at, segment, clearance }: IsClearOfEndsInput) {
  return at - segment.start < clearance ? false : segment.end - at >= clearance
}

interface MergeHopsInput {
  xs: number[]
  hopRadius: number
}

function mergeHops({ xs, hopRadius }: MergeHopsInput) {
  const hops: Hop[] = []
  for (const x of xs.toSorted((a, b) => a - b)) {
    const last = hops.at(-1)
    if (last !== undefined && x - last.high < 3 * hopRadius) last.high = x
    else hops.push({ low: x, high: x })
  }
  return hops
}
