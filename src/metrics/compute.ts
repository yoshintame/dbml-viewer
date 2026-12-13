import {
  getBounds,
  getFieldRowOffset,
  getGroupBox,
  getRectIntersectionArea,
  getTableRects,
  type Point,
  type Positions,
  type Rect,
  tableGeometry,
} from '#src/geometry/index'
import type { RoutedEdge } from '#src/routing/index'
import type { RefEnd, Schema } from '#src/schema/index'

import {
  doesSegmentEnterRect,
  geometryTolerance,
  getSegmentLength,
  getSegments,
  isPointOnSegment,
  isSamePoint,
  type Segment,
} from './segments'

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
  const rectsByTable = getTableRects({ schema, positions })
  const segmentsByEdge = edges.map((edge) => getSegments(edge.points))
  const groupBoxes = schema.groups.flatMap((group) => {
    const box = getGroupBox({ group, rectsByTable })
    return box === undefined ? [] : [{ group, box }]
  })

  const bounds = getBounds([
    ...rectsByTable.values(),
    ...groupBoxes.map(({ box }) => box),
    ...edges.flatMap((edge) =>
      edge.points.map((point) => ({ ...point, width: 0, height: 0 })),
    ),
  ])

  return {
    hard: {
      tableOverlaps: countTableOverlaps([...rectsByTable.values()]),
      edgesThroughTables: countEdgesThroughTables({
        segmentsByEdge,
        rects: [...rectsByTable.values()],
      }),
      sharedSegments: countSharedSegments({ edges, segmentsByEdge }),
      endpointsOffRow: countEndpointsOffRow({ schema, edges, rectsByTable }),
    },
    soft: {
      crossings: countCrossings(segmentsByEdge),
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
      groupForeignTables: groupBoxes.reduce(
        (sum, { group, box }) =>
          sum +
          [...rectsByTable].filter(([tableId, rect]) =>
            group.tableIds.includes(tableId)
              ? false
              : getRectIntersectionArea(rect, box) > 0,
          ).length,
        0,
      ),
      groupOverlaps: countTableOverlaps(groupBoxes.map(({ box }) => box)),
    },
  }
}

function countTableOverlaps(rects: Rect[]) {
  let count = 0
  rects.forEach((rect, index) => {
    for (const other of rects.slice(index + 1))
      if (getRectIntersectionArea(rect, other) > 0) count += 1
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
  for (const segments of segmentsByEdge)
    for (const rect of rects)
      if (
        segments.some((segment) =>
          overlapsBoundingBox(segment, rect)
            ? doesSegmentEnterRect(segment, rect)
            : false,
        )
      )
        count += 1
  return count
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

interface AxisSegment {
  edgeIndex: number
  fixed: number
  start: number
  end: number
}

function getAxisSegments(segmentsByEdge: Segment[][]) {
  const horizontal: AxisSegment[] = []
  const vertical: AxisSegment[] = []
  segmentsByEdge.forEach((segments, edgeIndex) => {
    for (const { a, b } of segments) {
      if (Math.abs(a.y - b.y) < geometryTolerance)
        horizontal.push({
          edgeIndex,
          fixed: a.y,
          start: Math.min(a.x, b.x),
          end: Math.max(a.x, b.x),
        })
      else if (Math.abs(a.x - b.x) < geometryTolerance)
        vertical.push({
          edgeIndex,
          fixed: a.x,
          start: Math.min(a.y, b.y),
          end: Math.max(a.y, b.y),
        })
    }
  })
  return { horizontal, vertical }
}

interface CountSharedSegmentsInput {
  edges: RoutedEdge[]
  segmentsByEdge: Segment[][]
}

function countSharedSegments({
  edges,
  segmentsByEdge,
}: CountSharedSegmentsInput) {
  const { horizontal, vertical } = getAxisSegments(segmentsByEdge)
  const sharingPairs = new Set<number>()

  for (const [segments, isHorizontal] of [
    [horizontal, true],
    [vertical, false],
  ] as const) {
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
        const overlap = isHorizontal
          ? {
              a: { x: start, y: segment.fixed },
              b: { x: end, y: segment.fixed },
            }
          : {
              a: { x: segment.fixed, y: start },
              b: { x: segment.fixed, y: end },
            }
        const midpoint = {
          x: (overlap.a.x + overlap.b.x) / 2,
          y: (overlap.a.y + overlap.b.y) / 2,
        }
        const bundle = getCommonTail(
          edges[segment.edgeIndex]?.points ?? [],
          edges[other.edgeIndex]?.points ?? [],
        )
        if (
          bundle.some((bundleSegment) =>
            isPointOnSegment(midpoint, bundleSegment),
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

function getCommonTail(first: Point[], second: Point[]): Segment[] {
  const orientations: [Point[], Point[]][] = [
    [first, second],
    [first, second.toReversed()],
    [first.toReversed(), second],
    [first.toReversed(), second.toReversed()],
  ]
  return orientations.flatMap(([a, b]) => {
    const start = a[0]
    const otherStart = b[0]
    if (start === undefined || otherStart === undefined) return []
    if (!isSamePoint(start, otherStart)) return []
    return walkCommonTail(a, b)
  })
}

function walkCommonTail(a: Point[], b: Point[]): Segment[] {
  const tail: Segment[] = []
  for (let index = 1; index < Math.min(a.length, b.length); index += 1) {
    const from = a[index - 1]
    const nextA = a[index]
    const nextB = b[index]
    if (from === undefined || nextA === undefined || nextB === undefined) break
    if (isSamePoint(nextA, nextB)) {
      tail.push({ a: from, b: nextA })
      continue
    }
    const nearer =
      getSegmentLength({ a: from, b: nextA }) <=
      getSegmentLength({ a: from, b: nextB })
        ? nextA
        : nextB
    const farther = nearer === nextA ? nextB : nextA
    if (isPointOnSegment(nearer, { a: from, b: farther }))
      tail.push({ a: from, b: nearer })
    break
  }
  return tail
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
  const rowCenter = rect.y + getFieldRowOffset(refEnd.fieldIndex)
  const withinRow = Math.abs(point.y - rowCenter) <= tableGeometry.rowHeight / 2
  return onSide ? withinRow : false
}

function countCrossings(segmentsByEdge: Segment[][]) {
  const { horizontal, vertical } = getAxisSegments(segmentsByEdge)
  let count = 0
  for (const h of horizontal)
    for (const v of vertical) {
      if (h.edgeIndex === v.edgeIndex) continue
      const insideHorizontal =
        v.fixed > h.start + geometryTolerance
          ? v.fixed < h.end - geometryTolerance
          : false
      if (!insideHorizontal) continue
      if (
        h.fixed > v.start + geometryTolerance
          ? h.fixed < v.end - geometryTolerance
          : false
      )
        count += 1
    }
  return count
}
