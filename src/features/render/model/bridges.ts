import {
  type AxisSegment,
  getAxisSegments,
  getPortsByEdge,
  getSegments,
  haveCommonPort,
  type RoutedEdge,
} from '#src/features/layout/index'
import type { Schema } from '#src/features/schema/index'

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
}

export function getBridges({
  schema,
  edges,
  hopRadius,
  clearance,
}: GetBridgesInput): HopsBySegment[] {
  const portsByEdge = getPortsByEdge({ schema, edges })
  const { horizontal, vertical } = getAxisSegments(
    edges.map((edge) => getSegments(edge.points)),
  )
  const crossingsBySegment = edges.map(() => new Map<number, number[]>())

  for (const h of horizontal)
    for (const v of vertical) {
      if (h.edgeIndex === v.edgeIndex) continue
      const isClear = [
        { at: v.fixed, segment: h },
        { at: h.fixed, segment: v },
      ].every(({ at, segment }) => isClearOfEnds({ at, segment, clearance }))
      if (!isClear) continue
      if (haveCommonPort(portsByEdge[h.edgeIndex], portsByEdge[v.edgeIndex]))
        continue
      const crossings = crossingsBySegment[h.edgeIndex]
      crossings?.set(h.segmentIndex, [
        ...(crossings.get(h.segmentIndex) ?? []),
        v.fixed,
      ])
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
