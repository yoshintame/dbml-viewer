import { sortBy, uniqBy } from 'es-toolkit'

import {
  getRefEndKey,
  isCompositeEnd,
  type RefEnd,
  type Schema,
} from '#src/features/schema/index'

import { tableGeometry } from './model'
import { getFieldRowOffset } from './tables'

export type EndAnchors = Map<string, number>

export function getEndAnchors(schema: Schema): EndAnchors {
  const ends = sortBy(
    uniqBy(
      schema.refs
        .flatMap(({ source, target }) => [source, target])
        .filter((end) => isCompositeEnd(end)),
      (end) => getRefEndKey(end),
    ),
    [(end) => getRefEndKey(end)],
  )
  const usedByTable = new Map<string, Set<number>>()
  const anchors: EndAnchors = new Map()
  for (const end of ends) {
    const used = usedByTable.get(end.tableId) ?? new Set<number>()
    const boundaries = getInnerBoundaries(getMembers(end.fieldIndexes))
    const boundary =
      boundaries.find((candidate) => !used.has(candidate)) ?? boundaries[0]
    if (boundary === undefined) continue
    used.add(boundary)
    usedByTable.set(end.tableId, used)
    anchors.set(
      getRefEndKey(end),
      tableGeometry.headerHeight + tableGeometry.rowHeight * boundary,
    )
  }
  return anchors
}

interface GetEndOffsetInput {
  anchors: EndAnchors
  end: RefEnd
}

export function getEndOffset({ anchors, end }: GetEndOffsetInput) {
  const members = getMembers(end.fieldIndexes)
  const [first] = members
  if (first === undefined)
    throw new Error(`Ref end ${end.tableId} has no field`)
  if (members.length === 1) return getFieldRowOffset(first)
  const anchor = anchors.get(getRefEndKey(end))
  if (anchor === undefined)
    throw new Error(`Composite end ${getRefEndKey(end)} has no anchor`)
  return anchor
}

interface EndSpan {
  top: number
  bottom: number
  memberOffsets: number[]
}

export function getEndSpan(end: RefEnd): EndSpan {
  const memberOffsets = getMembers(end.fieldIndexes).map((fieldIndex) =>
    getFieldRowOffset(fieldIndex),
  )
  return {
    top: Math.min(...memberOffsets),
    bottom: Math.max(...memberOffsets),
    memberOffsets,
  }
}

function getMembers(fieldIndexes: number[]) {
  return [...new Set(fieldIndexes)].toSorted((a, b) => a - b)
}

function getInnerBoundaries(members: number[]) {
  const first = members[0] ?? 0
  const last = members.at(-1) ?? first
  const middle = first + last + 1
  return Array.from(
    { length: last - first },
    (_, index) => first + 1 + index,
  ).toSorted(
    (a, b) => Math.abs(2 * a - middle) - Math.abs(2 * b - middle) || a - b,
  )
}
