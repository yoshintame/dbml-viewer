import {
  doesSegmentEnterRect,
  geometryTolerance,
  getAxisSegments,
  getClusterBoxes,
  getDiagramBounds,
  getEndSpan,
  getGroupBoxes,
  getRectIntersectionArea,
  getSegmentLength,
  getSegments,
  getTableRects,
  type Point,
  type Positions,
  type Rect,
  type Segment,
  tableGeometry,
} from '#src/features/layout/model/geometry/index'
import {
  countSharedSegments,
  type RoutedEdge,
} from '#src/features/layout/model/routing/index'
import type { RefEnd, Schema } from '#src/features/schema/index'
import { measure } from '#src/shared/probe/index'

import { getAffinityDistance } from './affinity'

export interface HardMetrics {
  tableOverlaps: number
  edgesThroughTables: number
  sharedSegments: number
  endpointsOffRow: number
}

export interface SoftMetrics {
  crossings: number
  bends: number
  length: number
  width: number
  height: number
  area: number
  tableArea: number
  aspectRatio: number
  groupForeignTables: number
  groupOverlaps: number
  affinity: number
}

export interface Metrics {
  hard: HardMetrics
  soft: SoftMetrics
}

interface ComputeMetricsInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function computeMetrics({
  schema,
  positions,
  edges,
}: ComputeMetricsInput): Metrics {
  const { rectsByTable, segmentsByEdge, groupBoxes, bounds } = measure(
    'metrics.geometry',
    () => {
      const rects = getTableRects({ schema, positions })
      const groups = getGroupBoxes({ schema, rectsByTable: rects })
      const clusterBoxes = getClusterBoxes({ schema, rectsByTable: rects })
      return {
        rectsByTable: rects,
        segmentsByEdge: edges.map((edge) => getSegments(edge.points)),
        groupBoxes: groups,
        bounds: getDiagramBounds({
          rects: [...rects.values()],
          frames: [...groups, ...clusterBoxes].map(({ box }) => box),
          edges,
        }),
      }
    },
  )

  return {
    hard: {
      tableOverlaps: measure('metrics.table-overlaps', () =>
        countTableOverlaps([...rectsByTable.values()]),
      ),
      edgesThroughTables: measure('metrics.edges-through-tables', () =>
        countEdgesThroughTables({
          segmentsByEdge,
          rects: [...rectsByTable.values()],
        }),
      ),
      sharedSegments: measure('metrics.shared-segments', () =>
        countSharedSegments({ schema, edges }),
      ),
      endpointsOffRow: measure('metrics.endpoints-off-row', () =>
        countEndpointsOffRow({ schema, edges, rectsByTable }),
      ),
    },
    soft: {
      crossings: measure('metrics.crossings', () =>
        countCrossings(segmentsByEdge),
      ),
      bends: edges.reduce(
        (sum, edge) => sum + Math.max(0, edge.points.length - 2),
        0,
      ),
      length: segmentsByEdge
        .flat()
        .reduce((sum, segment) => sum + getSegmentLength(segment), 0),
      width: bounds.width,
      height: bounds.height,
      area: bounds.width * bounds.height,
      tableArea: [...rectsByTable.values()].reduce(
        (sum, rect) => sum + rect.width * rect.height,
        0,
      ),
      aspectRatio: bounds.height > 0 ? bounds.width / bounds.height : 1,
      groupForeignTables: measure('metrics.group-foreign-tables', () =>
        groupBoxes.reduce(
          (sum, { group, box }) =>
            sum +
            [...rectsByTable].filter(([tableId, rect]) =>
              group.tableIds.includes(tableId)
                ? false
                : getRectIntersectionArea(rect, box) > 0,
            ).length,
          0,
        ),
      ),
      groupOverlaps: countTableOverlaps(groupBoxes.map(({ box }) => box)),
      affinity: measure('metrics.affinity', () =>
        getAffinityDistance({ schema, rectsByTable }),
      ),
    },
  }
}

function countTableOverlaps(rects: Rect[]) {
  const sorted = rects.toSorted((a, b) => a.x - b.x)
  let count = 0
  sorted.forEach((rect, index) => {
    for (
      let otherIndex = index + 1;
      otherIndex < sorted.length;
      otherIndex += 1
    ) {
      const other = sorted[otherIndex]
      if (other === undefined) break
      if (other.x >= rect.x + rect.width) break
      if (getRectIntersectionArea(rect, other) > 0) count += 1
    }
  })
  return count
}

interface CountEdgesThroughTablesInput {
  segmentsByEdge: Segment[][]
  rects: Rect[]
}

function countEdgesThroughTables({
  segmentsByEdge,
  rects,
}: CountEdgesThroughTablesInput) {
  let count = 0
  for (const segments of segmentsByEdge) {
    const edgeBox = getSegmentsBox(segments)
    for (const rect of rects) {
      if (isBoxSeparatedFromRect(edgeBox, rect)) continue
      for (const segment of segments)
        if (
          overlapsBoundingBox(segment, rect)
            ? doesSegmentEnterRect(segment, rect)
            : false
        ) {
          count += 1
          break
        }
    }
  }
  return count
}

interface SegmentsBox {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

function getSegmentsBox(segments: Segment[]): SegmentsBox {
  const box = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  }
  for (const { a, b } of segments) {
    box.minX = Math.min(box.minX, a.x, b.x)
    box.maxX = Math.max(box.maxX, a.x, b.x)
    box.minY = Math.min(box.minY, a.y, b.y)
    box.maxY = Math.max(box.maxY, a.y, b.y)
  }
  return box
}

function isBoxSeparatedFromRect(box: SegmentsBox, rect: Rect) {
  const separatedX = box.maxX <= rect.x ? true : box.minX >= rect.x + rect.width
  if (separatedX) return true
  return box.maxY <= rect.y ? true : box.minY >= rect.y + rect.height
}

function overlapsBoundingBox({ a, b }: Segment, rect: Rect) {
  const separatedX =
    Math.max(a.x, b.x) <= rect.x
      ? true
      : Math.min(a.x, b.x) >= rect.x + rect.width
  const separatedY =
    Math.max(a.y, b.y) <= rect.y
      ? true
      : Math.min(a.y, b.y) >= rect.y + rect.height
  return separatedX ? false : !separatedY
}

interface CountEndpointsOffRowInput {
  schema: Schema
  edges: RoutedEdge[]
  rectsByTable: Map<string, Rect>
}

function countEndpointsOffRow({
  schema,
  edges,
  rectsByTable,
}: CountEndpointsOffRowInput) {
  const refsById = new Map(schema.refs.map((ref) => [ref.id, ref]))
  return edges.reduce((sum, edge) => {
    const ref = refsById.get(edge.refId)
    if (ref === undefined) return sum + 2
    const [start, end] = [edge.points[0], edge.points.at(-1)]
    const ends: [Point | undefined, RefEnd][] = [
      [start, ref.source],
      [end, ref.target],
    ]
    return (
      sum +
      ends.filter(
        ([point, refEnd]) => !isOnFieldRow({ point, refEnd, rectsByTable }),
      ).length
    )
  }, 0)
}

interface IsOnFieldRowInput {
  point: Point | undefined
  refEnd: RefEnd
  rectsByTable: Map<string, Rect>
}

function isOnFieldRow({ point, refEnd, rectsByTable }: IsOnFieldRowInput) {
  const rect = rectsByTable.get(refEnd.tableId)
  if (point === undefined || rect === undefined) return false
  const onSide = [rect.x, rect.x + rect.width].some(
    (x) => Math.abs(point.x - x) < geometryTolerance,
  )
  const { top, bottom } = getEndSpan(refEnd)
  const reach = tableGeometry.rowHeight / 2
  const withinRows =
    point.y >= rect.y + top - reach ? point.y <= rect.y + bottom + reach : false
  return onSide ? withinRows : false
}

function countCrossings(segmentsByEdge: Segment[][]) {
  const { horizontal, vertical } = getAxisSegments(segmentsByEdge)
  const sortedVertical = vertical.toSorted((a, b) => a.fixed - b.fixed)
  const crossingPoints = new Set<string>()
  for (const h of horizontal) {
    const low = h.start + geometryTolerance
    const high = h.end - geometryTolerance
    for (
      let index = findFirstAbove(sortedVertical, low);
      index < sortedVertical.length;
      index += 1
    ) {
      const v = sortedVertical[index]
      if (v === undefined) break
      if (v.fixed >= high) break
      if (h.edgeIndex === v.edgeIndex) continue
      if (
        h.fixed > v.start + geometryTolerance
          ? h.fixed < v.end - geometryTolerance
          : false
      )
        crossingPoints.add(`${Math.round(v.fixed)},${Math.round(h.fixed)}`)
    }
  }
  return crossingPoints.size
}

function findFirstAbove(sorted: { fixed: number }[], value: number) {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((sorted[middle]?.fixed ?? Infinity) > value) high = middle
    else low = middle + 1
  }
  return low
}
