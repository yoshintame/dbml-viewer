import {
  getTableRects,
  groupInsets,
  type Positions,
  type Rect,
} from '#src/geometry/index'
import type { Schema } from '#src/schema/index'

export const compactionSpacing = {
  gapX: 100,
  gapY: 40,
} as const

interface CompactLayoutInput {
  schema: Schema
  positions: Positions
}

export function compactLayout({
  schema,
  positions,
}: CompactLayoutInput): Positions {
  const groupByTable = new Map(
    schema.tables.map((table) => [table.id, table.groupId] as const),
  )
  const rects = [...getTableRects({ schema, positions })].map(
    ([tableId, rect]) => ({ tableId, ...rect }),
  )
  const getGap = (first: string, second: string, gap: number) =>
    groupByTable.get(first) === groupByTable.get(second)
      ? gap
      : gap + groupInsets.left + groupInsets.right

  const compactedX = sweep({
    items: rects,
    axis: Axis.X,
    getGap: (first, second) => getGap(first, second, compactionSpacing.gapX),
  })
  const compactedY = sweep({
    items: compactedX,
    axis: Axis.Y,
    getGap: (first, second) => getGap(first, second, compactionSpacing.gapY),
  })

  return new Map(
    compactedY.map(({ tableId, x, y }) => [tableId, { x, y }] as const),
  )
}

enum Axis {
  X = 'x',
  Y = 'y',
}

interface SweepItem extends Rect {
  tableId: string
}

interface SweepInput {
  items: SweepItem[]
  axis: Axis
  getGap: (first: string, second: string) => number
}

function sweep({ items, axis, getGap }: SweepInput): SweepItem[] {
  const isX = axis === Axis.X
  const start = (item: Rect) => (isX ? item.x : item.y)
  const size = (item: Rect) => (isX ? item.width : item.height)
  const crossStart = (item: Rect) => (isX ? item.y : item.x)
  const crossSize = (item: Rect) => (isX ? item.height : item.width)
  const ordered = items.toSorted((a, b) =>
    start(a) === start(b)
      ? a.tableId.localeCompare(b.tableId)
      : start(a) - start(b),
  )
  const placed: SweepItem[] = []

  for (const item of ordered) {
    const bound = placed.reduce((limit, other) => {
      const gap = getGap(other.tableId, item.tableId)
      const crossGap =
        Math.max(crossStart(item), crossStart(other)) -
        Math.min(
          crossStart(item) + crossSize(item),
          crossStart(other) + crossSize(other),
        )
      const isSeparated =
        crossGap >= (isX ? compactionSpacing.gapY : compactionSpacing.gapX)
      return Math.max(
        limit,
        isSeparated ? start(other) : start(other) + size(other) + gap,
      )
    }, Number.NEGATIVE_INFINITY)
    const origin = Number.isFinite(bound) ? bound : 0
    placed.push(isX ? { ...item, x: origin } : { ...item, y: origin })
  }

  return placed
}
