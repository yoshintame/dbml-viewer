import {
  Axis,
  type AxisSegment,
  geometryTolerance,
  getAxisSegments,
  getSegments,
  getTableRects,
  type Point,
  type Positions,
  type Rect,
  type Segment,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { type RoutedEdge, routingConfig } from './model'
import { getPortsByEdge, haveCommonPort } from './ports'

const portZoneHalfHeight = 8

export interface Box {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface ChangedSegment {
  edgeIndex: number
  segmentIndex: number
}

export interface Track {
  fixed: number
  start: number
  end: number
  segments: AxisSegment[]
}

export interface RouteContext {
  rects: Rect[]
  portsByEdge: string[][]
  bundledByEdge: Set<number>[]
}

interface GetRouteContextInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function getRouteContext({
  schema,
  positions,
  edges,
}: GetRouteContextInput): RouteContext {
  const portsByEdge = getPortsByEdge({ schema, edges })
  return {
    rects: [...getTableRects({ schema, positions }).values()],
    portsByEdge,
    bundledByEdge: portsByEdge.map(
      (ports) =>
        new Set(
          portsByEdge.flatMap((others, otherIndex) =>
            haveCommonPort(ports, others) ? [otherIndex] : [],
          ),
        ),
    ),
  }
}

interface PortZone {
  rect: Rect
  end: number
}

export interface RouteState {
  pointsByEdge: Point[][]
  segmentsByEdge: Segment[][]
  arcsByEdge: number[][]
  zonesByEdge: PortZone[][]
  boxesByEdge: Box[]
}

export function getRouteState(pointsByEdge: Point[][]): RouteState {
  return {
    pointsByEdge,
    segmentsByEdge: pointsByEdge.map((points) => getSegments(points)),
    arcsByEdge: pointsByEdge.map((points) => getArcLengths(points)),
    zonesByEdge: pointsByEdge.map((points) => getPortZones(points)),
    boxesByEdge: pointsByEdge.map((points) => getReachBox(points)),
  }
}

interface GetMovedStateInput {
  state: RouteState
  movedByEdge: Map<number, Point[]>
}

export function getMovedState({ state, movedByEdge }: GetMovedStateInput) {
  const moved = getRouteState([...movedByEdge.values()])
  const indexes = [...movedByEdge.keys()]
  const replace = <T>(items: T[], replacements: T[]) =>
    items.map((item, index) => {
      const at = indexes.indexOf(index)
      return at === -1 ? item : (replacements[at] ?? item)
    })
  return {
    pointsByEdge: replace(state.pointsByEdge, moved.pointsByEdge),
    segmentsByEdge: replace(state.segmentsByEdge, moved.segmentsByEdge),
    arcsByEdge: replace(state.arcsByEdge, moved.arcsByEdge),
    zonesByEdge: replace(state.zonesByEdge, moved.zonesByEdge),
    boxesByEdge: replace(state.boxesByEdge, moved.boxesByEdge),
  }
}

function getArcLengths(points: Point[]) {
  let length = 0
  return points.map((point, index) => {
    const previous = points[index - 1]
    if (previous !== undefined)
      length += Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y)
    return length
  })
}

function getReachBox(points: Point[]): Box {
  const reach = routingConfig.stubLength
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    minX: Math.min(...xs) - reach,
    maxX: Math.max(...xs) + reach,
    minY: Math.min(...ys) - reach,
    maxY: Math.max(...ys) + reach,
  }
}

function getPortZones(points: Point[]): PortZone[] {
  const ends = [
    [points[0], points[1]],
    [points.at(-1), points.at(-2)],
  ]
  return ends.flatMap(([port, next], end) => {
    if (port === undefined || next === undefined) return []
    const direction = Math.sign(next.x - port.x)
    if (direction === 0) return []
    const x = direction > 0 ? port.x : port.x - routingConfig.stubLength
    return [
      {
        rect: {
          x,
          y: port.y - portZoneHalfHeight,
          width: routingConfig.stubLength,
          height: 2 * portZoneHalfHeight,
        },
        end,
      },
    ]
  })
}

export function doBoxesOverlap(
  first: Box | undefined,
  second: Box | undefined,
) {
  if (first === undefined) return false
  if (second === undefined) return false
  return Math.max(first.minX - second.maxX, second.minX - first.maxX) <= 0
    ? Math.max(first.minY - second.maxY, second.minY - first.maxY) <= 0
    : false
}

export function getSegmentBox({ a, b }: Segment): Box {
  return getPointsBox([a, b])
}

export function getAxisSegmentBox({
  axis,
  fixed,
  start,
  end,
}: AxisSegment): Box {
  return axis === Axis.Vertical
    ? { minX: fixed, maxX: fixed, minY: start, maxY: end }
    : { minX: start, maxX: end, minY: fixed, maxY: fixed }
}

export function getPointsBox(points: Point[]): Box {
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

export function getTracks(segments: AxisSegment[]) {
  const tracks: Track[] = []
  const sorted = segments.toSorted((a, b) =>
    Math.abs(a.fixed - b.fixed) < geometryTolerance
      ? a.start - b.start
      : a.fixed - b.fixed,
  )
  for (const segment of sorted) {
    const track = [tracks.at(-1)].find((candidate) =>
      candidate === undefined
        ? false
        : isOnTrack({ segment, track: candidate }),
    )
    if (track !== undefined) {
      track.segments.push(segment)
      track.end = Math.max(track.end, segment.end)
      continue
    }
    tracks.push({
      fixed: segment.fixed,
      start: segment.start,
      end: segment.end,
      segments: [segment],
    })
  }
  return tracks
}

interface IsOnTrackInput {
  segment: AxisSegment
  track: Track
}

function isOnTrack({ segment, track }: IsOnTrackInput) {
  return [
    Math.abs(segment.fixed - track.fixed) < geometryTolerance,
    segment.start <= track.end + geometryTolerance,
  ].every(Boolean)
}

interface GetBundleTrackInput {
  context: RouteContext
  state: RouteState
  segment: Pick<AxisSegment, 'edgeIndex' | 'segmentIndex' | 'axis' | 'fixed'>
}

export function getBundleTrack({
  context,
  state,
  segment,
}: GetBundleTrackInput) {
  const bundled = context.bundledByEdge[segment.edgeIndex] ?? new Set()
  const segments = getAxisSegments(
    state.segmentsByEdge.map((segments, edgeIndex) =>
      bundled.has(edgeIndex) ? segments : [],
    ),
  )[segment.axis === Axis.Vertical ? 'vertical' : 'horizontal'].filter(
    ({ fixed }) => Math.abs(fixed - segment.fixed) < geometryTolerance,
  )
  return getTracks(segments).find((track) =>
    track.segments.some(({ edgeIndex, segmentIndex }) =>
      edgeIndex === segment.edgeIndex
        ? segmentIndex === segment.segmentIndex
        : false,
    ),
  )
}

export function getChangedSegments(members: ChangedSegment[]) {
  const keys = new Set<string>()
  return members.flatMap(({ edgeIndex, segmentIndex }) =>
    [segmentIndex - 1, segmentIndex, segmentIndex + 1].flatMap((index) => {
      const key = `${edgeIndex}:${index}`
      if (keys.has(key)) return []
      keys.add(key)
      return [{ edgeIndex, segmentIndex: index }]
    }),
  )
}
