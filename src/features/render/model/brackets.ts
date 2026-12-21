import {
  getEndAnchors,
  getEndOffset,
  getEndSpan,
  type Rect,
  type RoutedEdge,
  Side,
} from '#src/features/layout/index'
import {
  getRefEndKey,
  isCompositeEnd,
  type Schema,
} from '#src/features/schema/index'

export interface Bracket {
  side: Side
  x: number
  top: number
  bottom: number
  anchor: number
  members: number[]
}

interface GetBracketsInput {
  schema: Schema
  edges: RoutedEdge[]
  rectsByTable: Map<string, Rect>
}

export function getBrackets({
  schema,
  edges,
  rectsByTable,
}: GetBracketsInput): Bracket[] {
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  const bracketsByKey = new Map<string, Bracket>()
  const anchors = getEndAnchors(schema)

  for (const edge of edges) {
    const ref = refsById.get(edge.refId)
    if (ref === undefined) continue
    const ends = [
      { end: ref.source, point: edge.points[0] },
      { end: ref.target, point: edge.points.at(-1) },
    ]
    for (const { end, point } of ends) {
      const rect = rectsByTable.get(end.tableId)
      if (!isCompositeEnd(end) || rect === undefined || point === undefined)
        continue
      const side = point.x < rect.x + rect.width / 2 ? Side.Left : Side.Right
      const key = `${getRefEndKey(end)}#${side}`
      if (bracketsByKey.has(key)) continue
      const span = getEndSpan(end)
      bracketsByKey.set(key, {
        side,
        x: side === Side.Left ? rect.x : rect.x + rect.width,
        top: rect.y + span.top,
        bottom: rect.y + span.bottom,
        anchor: rect.y + getEndOffset({ anchors, end }),
        members: span.memberOffsets.map((offset) => rect.y + offset),
      })
    }
  }

  return [...bracketsByKey.values()]
}
