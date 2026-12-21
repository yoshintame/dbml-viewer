import {
  geometryTolerance,
  getAxisSegments,
  getSegments,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import type { RoutedEdge } from './model'

interface CountSharedSegmentsInput {
  schema: Schema
  edges: RoutedEdge[]
}

export function countSharedSegments({
  schema,
  edges,
}: CountSharedSegmentsInput) {
  const { horizontal, vertical } = getAxisSegments(
    edges.map((edge) => getSegments(edge.points)),
  )
  const portsByEdge = getPortsByEdge({ schema, edges })
  const sharingPairs = new Set<number>()

  for (const segments of [horizontal, vertical]) {
    const sorted = segments.toSorted((a, b) => a.fixed - b.fixed)
    sorted.forEach((segment, index) => {
      for (
        let otherIndex = index + 1;
        otherIndex < sorted.length;
        otherIndex += 1
      ) {
        const other = sorted[otherIndex]
        if (other === undefined) break
        if (other.fixed - segment.fixed >= geometryTolerance) break
        if (other.edgeIndex === segment.edgeIndex) continue
        const start = Math.max(segment.start, other.start)
        const end = Math.min(segment.end, other.end)
        if (end - start <= geometryTolerance) continue
        if (
          haveCommonPort(
            portsByEdge[segment.edgeIndex],
            portsByEdge[other.edgeIndex],
          )
        )
          continue
        const low = Math.min(segment.edgeIndex, other.edgeIndex)
        const high = Math.max(segment.edgeIndex, other.edgeIndex)
        sharingPairs.add(low * edges.length + high)
      }
    })
  }

  return sharingPairs.size
}

interface GetPortsByEdgeInput {
  schema: Schema
  edges: RoutedEdge[]
}

function getPortsByEdge({ schema, edges }: GetPortsByEdgeInput) {
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  return edges.map((edge) => {
    const ref = refsById.get(edge.refId)
    return ref === undefined
      ? []
      : [ref.source, ref.target].map(
          ({ tableId, fieldIndex }) => `${tableId}#${fieldIndex}`,
        )
  })
}

function haveCommonPort(
  first: string[] | undefined,
  second: string[] | undefined,
) {
  return (first ?? []).some((port) => (second ?? []).includes(port))
}
