import type { Schema } from '#src/features/schema/index'

import type { RoutedEdge } from './model'

interface GetPortsByEdgeInput {
  schema: Schema
  edges: RoutedEdge[]
}

export function getPortsByEdge({ schema, edges }: GetPortsByEdgeInput) {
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

export function haveCommonPort(
  first: string[] | undefined,
  second: string[] | undefined,
) {
  return (first ?? []).some((port) => (second ?? []).includes(port))
}
