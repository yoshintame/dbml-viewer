import { getTableAffinities } from '#src/features/layout/model/analysis/index'
import {
  getRectIntersectionArea,
  type Rect,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

const affinityGeometry = {
  columnPitch: 380,
  rowPitch: 200,
  maxColumnNeighbourGap: 120,
  maxRowNeighbourGap: 260,
  minAlignedShare: 0.5,
} as const

interface GetAffinityDistanceInput {
  schema: Schema
  rectsByTable: Map<string, Rect>
}

export function getAffinityDistance({
  schema,
  rectsByTable,
}: GetAffinityDistanceInput) {
  const rects = [...rectsByTable.values()]
  return getTableAffinities(schema).reduce((sum, { a, b, weight }) => {
    const first = rectsByTable.get(a)
    const second = rectsByTable.get(b)
    if (first === undefined || second === undefined) return sum
    return sum + weight * getCellDistance({ first, second, rects })
  }, 0)
}

interface GetCellDistanceInput {
  first: Rect
  second: Rect
  rects: Rect[]
}

export function getCellDistance({
  first,
  second,
  rects,
}: GetCellDistanceInput) {
  const x = getAxisRelation({
    start: first.x,
    size: first.width,
    otherStart: second.x,
    otherSize: second.width,
  })
  const y = getAxisRelation({
    start: first.y,
    size: first.height,
    otherStart: second.y,
    otherSize: second.height,
  })
  const others = rects.filter((rect) => rect !== first && rect !== second)

  const isColumnNeighbour =
    x.alignedShare >= affinityGeometry.minAlignedShare
      ? y.gap <= affinityGeometry.maxColumnNeighbourGap
        ? isGapEmpty({
            gap: {
              x: x.overlapStart,
              y: y.gapStart,
              width: x.overlapEnd - x.overlapStart,
              height: y.gap,
            },
            others,
          })
        : false
      : false
  const isRowNeighbour =
    y.alignedShare >= affinityGeometry.minAlignedShare
      ? x.gap <= affinityGeometry.maxRowNeighbourGap
        ? isGapEmpty({
            gap: {
              x: x.gapStart,
              y: y.overlapStart,
              width: x.gap,
              height: y.overlapEnd - y.overlapStart,
            },
            others,
          })
        : false
      : false
  if (isColumnNeighbour ? true : isRowNeighbour) return 0

  return (
    1 + x.gap / affinityGeometry.columnPitch + y.gap / affinityGeometry.rowPitch
  )
}

interface GetAxisRelationInput {
  start: number
  size: number
  otherStart: number
  otherSize: number
}

function getAxisRelation({
  start,
  size,
  otherStart,
  otherSize,
}: GetAxisRelationInput) {
  const end = start + size
  const otherEnd = otherStart + otherSize
  const overlapStart = Math.max(start, otherStart)
  const overlapEnd = Math.min(end, otherEnd)
  const overlap = overlapEnd - overlapStart
  return {
    overlapStart,
    overlapEnd,
    alignedShare: Math.max(0, overlap) / Math.max(1, Math.min(size, otherSize)),
    gap: Math.max(0, -overlap),
    gapStart: Math.min(end, otherEnd),
  }
}

interface IsGapEmptyInput {
  gap: Rect
  others: Rect[]
}

function isGapEmpty({ gap, others }: IsGapEmptyInput) {
  return others.every((rect) => getRectIntersectionArea(rect, gap) <= 0)
}
