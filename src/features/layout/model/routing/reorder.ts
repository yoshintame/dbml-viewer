import {
  type AxisSegment,
  doesSegmentEnterRect,
  geometryTolerance,
  getAxisSegments,
  getSegments,
  getTableRects,
  isAxisAligned,
  type Point,
  type Positions,
  type Rect,
  type Segment,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { type RoutedEdge, routingConfig } from './model'
import { simplifyPolyline } from './polyline'
import { getPortsByEdge, haveCommonPort } from './ports'
import { getCommonPrefix } from './prefix'

const maxSwapPasses = 4
const maxChannelSpacing = 1.5 * routingConfig.idealNudgingDistance
export const minJogLength = routingConfig.idealNudgingDistance / 2
const portZoneHalfHeight = 8

export enum Axis {
  Horizontal = 'horizontal',
  Vertical = 'vertical',
}

export interface ChannelSegment extends AxisSegment {
  axis: Axis
}

interface Track {
  fixed: number
  start: number
  end: number
  segments: ChannelSegment[]
}

interface SwapCandidate {
  first: Track
  second: Track
}

interface ReorderChannelsInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function reorderChannels({
  schema,
  positions,
  edges,
}: ReorderChannelsInput): RoutedEdge[] {
  const context = getSwapContext({ schema, positions, edges })
  let current = edges
  let changedBoxes: Box[] | undefined
  for (let pass = 0; pass < maxSwapPasses; pass += 1) {
    const result = runSwapPass({ context, edges: current, changedBoxes })
    if (result.changedBoxes.length === 0) break
    current = result.edges
    changedBoxes = result.changedBoxes
  }
  return current
}

export interface SwapContext {
  rects: Rect[]
  portsByEdge: string[][]
  bundledByEdge: Set<number>[]
}

export function getSwapContext({
  schema,
  positions,
  edges,
}: ReorderChannelsInput): SwapContext {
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

export interface RouteState {
  pointsByEdge: Point[][]
  segmentsByEdge: Segment[][]
  arcsByEdge: number[][]
  zonesByEdge: PortZone[][]
  boxesByEdge: Box[]
}

interface PortZone {
  rect: Rect
  end: number
}

export interface Box {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

interface RunSwapPassInput {
  context: SwapContext
  edges: RoutedEdge[]
  changedBoxes: Box[] | undefined
}

function runSwapPass({ context, edges, changedBoxes }: RunSwapPassInput) {
  const swappedEdges = new Set<number>()
  let current = edges
  let state = getRouteState(edges.map(({ points }) => points))
  for (const candidate of getSwapCandidates({ context, state })) {
    const edgeIndexes = [
      ...new Set(
        [candidate.first, candidate.second].flatMap(({ segments }) =>
          segments.map(({ edgeIndex }) => edgeIndex),
        ),
      ),
    ]
    if (edgeIndexes.some((index) => swappedEdges.has(index))) continue
    const isNearChange =
      changedBoxes === undefined
        ? true
        : edgeIndexes.some((index) =>
            changedBoxes.some((box) =>
              doBoxesOverlap(box, state.boxesByEdge[index]),
            ),
          )
    if (!isNearChange) continue
    const movedByEdge = getSwappedPoints({ edges: current, candidate })
    if (movedByEdge === undefined) continue
    const swappedState = getMovedState({ state, movedByEdge })
    if (
      !isBetterSwap({
        context,
        before: state,
        after: swappedState,
        changed: getChangedSegments(candidate),
      })
    )
      continue
    current = current.map((edge, index) => {
      const points = movedByEdge.get(index)
      return points === undefined ? edge : { ...edge, points }
    })
    state = swappedState
    for (const index of edgeIndexes) swappedEdges.add(index)
  }
  return {
    edges: current,
    changedBoxes: [...swappedEdges].flatMap((index) => {
      const box = state.boxesByEdge[index]
      return box === undefined ? [] : [box]
    }),
  }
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

interface GetSwapCandidatesInput {
  context: SwapContext
  state: RouteState
}

function getSwapCandidates({ context, state }: GetSwapCandidatesInput) {
  const { segmentsByEdge } = state
  const { horizontal, vertical } = getAxisSegments(segmentsByEdge)
  const candidates: SwapCandidate[] = []

  for (const [axis, segments] of [
    [Axis.Horizontal, horizontal],
    [Axis.Vertical, vertical],
  ] as const) {
    const tracks = getTracks({
      segments: segments.map((segment) => ({ ...segment, axis })),
      context,
    }).filter((track) => isMovable({ track, segmentsByEdge }))
    tracks.forEach((first, index) => {
      for (const second of tracks.slice(index + 1)) {
        if (second.fixed - first.fixed > maxChannelSpacing) break
        if (second.fixed - first.fixed < geometryTolerance) continue
        if (getOverlap(first, second) <= geometryTolerance) continue
        const pairs = first.segments.flatMap((segment) =>
          second.segments.map((other) => [segment.edgeIndex, other.edgeIndex]),
        )
        const isBundled = pairs.some(([edgeIndex = 0, otherIndex = 0]) =>
          haveCommonPort(
            context.portsByEdge[edgeIndex],
            context.portsByEdge[otherIndex],
          ),
        )
        if (isBundled) continue
        const doTouch = [
          [first, second],
          [second, first],
        ].some(([track, other]) =>
          getLocalSegments({ track, segmentsByEdge }).some((segment) =>
            (other?.segments ?? []).some(
              ({ edgeIndex, segmentIndex }) =>
                getContact(
                  segment,
                  segmentsByEdge[edgeIndex]?.[segmentIndex],
                ) !== undefined,
            ),
          ),
        )
        if (doTouch) candidates.push({ first, second })
      }
    })
  }
  return candidates
}

interface GetTracksInput {
  segments: ChannelSegment[]
  context: SwapContext
}

function getTracks({ segments, context }: GetTracksInput) {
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
  return tracks.filter((track) =>
    track.segments.every((segment) =>
      track.segments.every((other) =>
        haveCommonPort(
          context.portsByEdge[segment.edgeIndex],
          context.portsByEdge[other.edgeIndex],
        ),
      ),
    ),
  )
}

interface IsOnTrackInput {
  segment: ChannelSegment
  track: Track
}

function isOnTrack({ segment, track }: IsOnTrackInput) {
  return [
    Math.abs(segment.fixed - track.fixed) < geometryTolerance,
    segment.start <= track.end + geometryTolerance,
  ].every(Boolean)
}

interface IsMovableInput {
  track: Track
  segmentsByEdge: Segment[][]
}

function isMovable({ track, segmentsByEdge }: IsMovableInput) {
  return track.segments.every((segment) => {
    const count = segmentsByEdge[segment.edgeIndex]?.length ?? 0
    return segment.segmentIndex > 0 ? segment.segmentIndex < count - 1 : false
  })
}

interface Span {
  start: number
  end: number
}

function getOverlap(first: Span, second: Span) {
  return Math.min(first.end, second.end) - Math.max(first.start, second.start)
}

interface GetLocalSegmentsInput {
  track: Track | undefined
  segmentsByEdge: Segment[][]
}

function getLocalSegments({ track, segmentsByEdge }: GetLocalSegmentsInput) {
  return (track?.segments ?? []).flatMap(({ edgeIndex, segmentIndex }) =>
    [segmentIndex - 1, segmentIndex, segmentIndex + 1].flatMap((index) => {
      const segment = segmentsByEdge[edgeIndex]?.[index]
      return segment === undefined ? [] : [segment]
    }),
  )
}

interface GetSwappedPointsInput {
  edges: RoutedEdge[]
  candidate: SwapCandidate
}

function getSwappedPoints({ edges, candidate }: GetSwappedPointsInput) {
  const { first, second } = candidate
  const moves = [
    ...first.segments.map((segment) => ({ segment, to: second.fixed })),
    ...second.segments.map((segment) => ({ segment, to: first.fixed })),
  ]
  const movedByEdge = new Map<number, Point[]>()
  for (const { segment, to } of moves) {
    const points =
      movedByEdge.get(segment.edgeIndex) ?? edges[segment.edgeIndex]?.points
    if (points === undefined) return undefined
    const moved = moveSegment({ points, segment, to })
    if (moved === undefined) return undefined
    movedByEdge.set(segment.edgeIndex, moved)
  }
  return [...movedByEdge.values()].every((points) => keepsShape(points))
    ? movedByEdge
    : undefined
}

export function keepsShape(points: Point[]) {
  return [
    simplifyPolyline(points).length === points.length,
    getSegments(points).every((segment) => isAxisAligned(segment)),
  ].every(Boolean)
}

interface MoveSegmentInput {
  points: Point[]
  segment: Pick<ChannelSegment, 'axis' | 'segmentIndex'>
  to: number
}

export function moveSegment({ points, segment, to }: MoveSegmentInput) {
  const index = segment.segmentIndex
  const moved = points.map((point, pointIndex) =>
    [index, index + 1].includes(pointIndex)
      ? segment.axis === Axis.Vertical
        ? { x: to, y: point.y }
        : { x: point.x, y: to }
      : point,
  )
  const lastSegment = points.length - 2
  const keepsNeighbours = [index - 1, index + 1].every((neighbour) => {
    const [before = 0, after = 0] = [points, moved].map((path) => {
      const a = path[neighbour]
      const b = path[neighbour + 1]
      return a !== undefined
        ? b !== undefined
          ? b.x - a.x + (b.y - a.y)
          : 0
        : 0
    })
    const minLength = [0, lastSegment].includes(neighbour)
      ? routingConfig.stubLength
      : minJogLength
    return [
      Math.sign(before) === Math.sign(after),
      Math.abs(after) >= minLength - geometryTolerance,
    ].every(Boolean)
  })
  return keepsNeighbours ? moved : undefined
}

export interface ChangedSegment {
  edgeIndex: number
  segmentIndex: number
}

function getChangedSegments({ first, second }: SwapCandidate) {
  const keys = new Set<string>()
  return [...first.segments, ...second.segments].flatMap(
    ({ edgeIndex, segmentIndex }) =>
      [segmentIndex - 1, segmentIndex, segmentIndex + 1].flatMap((index) => {
        const key = `${edgeIndex}:${index}`
        if (keys.has(key)) return []
        keys.add(key)
        return [{ edgeIndex, segmentIndex: index }]
      }),
  )
}

interface IsBetterSwapInput {
  context: SwapContext
  before: RouteState
  after: RouteState
  changed: ChangedSegment[]
}

function isBetterSwap({ context, before, after, changed }: IsBetterSwapInput) {
  const old = getSwapCost({ context, state: before, changed })
  const next = getSwapCost({ context, state: after, changed })
  if (next.crossings >= old.crossings) return false
  return [
    next.contacts - old.contacts,
    next.shared - old.shared,
    next.throughTables - old.throughTables,
    next.zoneIntrusions - old.zoneIntrusions,
  ].every((change) => change <= 0)
}

interface GetSwapCostInput {
  context: SwapContext
  state: RouteState
  changed: ChangedSegment[]
}

export function getSwapCost({ context, state, changed }: GetSwapCostInput) {
  const { segmentsByEdge, zonesByEdge, boxesByEdge } = state
  const crossingPoints = new Set<string>()
  const trunkLengthByKey = new Map<string, number>()
  const cost = { contacts: 0, shared: 0, throughTables: 0, zoneIntrusions: 0 }

  for (const { edgeIndex, segmentIndex } of changed) {
    const segment = segmentsByEdge[edgeIndex]?.[segmentIndex]
    if (segment === undefined) continue
    const box = getSegmentBox(segment)
    cost.throughTables += context.rects.filter((rect) =>
      doBoxesOverlap(box, {
        minX: rect.x,
        maxX: rect.x + rect.width,
        minY: rect.y,
        maxY: rect.y + rect.height,
      })
        ? doesSegmentEnterRect(segment, rect)
        : false,
    ).length
    segmentsByEdge.forEach((others, otherIndex) => {
      if (otherIndex === edgeIndex) return
      if (!doBoxesOverlap(box, boxesByEdge[otherIndex])) return
      const isBundled = context.bundledByEdge[edgeIndex]?.has(otherIndex)
      const isForeignAt = (point: Point, otherSegmentIndex: number) =>
        isBundled === true
          ? !isOnCommonTrunk({
              context,
              state,
              trunkLengthByKey,
              first: { edgeIndex, segmentIndex },
              second: {
                edgeIndex: otherIndex,
                segmentIndex: otherSegmentIndex,
              },
              point,
            })
          : true
      others.forEach((other, otherSegmentIndex) => {
        const contact = getContact(segment, other)
        if (contact?.isProper === true)
          crossingPoints.add(
            `${Math.round(contact.point.x)},${Math.round(contact.point.y)}`,
          )
        else if (
          contact !== undefined
            ? isForeignAt(contact.point, otherSegmentIndex)
            : false
        )
          cost.contacts += 1
        const overlap = getCollinearOverlapPoint(segment, other)
        if (
          overlap !== undefined
            ? isForeignAt(overlap, otherSegmentIndex)
            : false
        )
          cost.shared += 1
      })
      const ownPorts = context.portsByEdge[edgeIndex] ?? []
      const otherPorts = context.portsByEdge[otherIndex] ?? []
      for (const zone of zonesByEdge[otherIndex] ?? []) {
        if (ownPorts.includes(otherPorts[zone.end] ?? '')) continue
        if (doesSegmentOverlapZone(segment, zone.rect)) cost.zoneIntrusions += 1
      }
    })
  }
  return { ...cost, crossings: crossingPoints.size }
}

interface IsOnCommonTrunkInput {
  context: SwapContext
  state: RouteState
  trunkLengthByKey: Map<string, number>
  first: ChangedSegment
  second: ChangedSegment
  point: Point
}

function isOnCommonTrunk({
  context,
  state,
  trunkLengthByKey,
  first,
  second,
  point,
}: IsOnCommonTrunkInput) {
  const [firstPorts = [], secondPorts = []] = [first, second].map(
    ({ edgeIndex }) => context.portsByEdge[edgeIndex],
  )
  return firstPorts.some((port) => {
    const ends = [
      { ...first, end: firstPorts.indexOf(port) },
      { ...second, end: secondPorts.indexOf(port) },
    ]
    const lengthsFromPort = ends.map(({ edgeIndex, segmentIndex, end }) => {
      if (end === -1) return undefined
      const arcs = state.arcsByEdge[edgeIndex] ?? []
      const start = state.segmentsByEdge[edgeIndex]?.[segmentIndex]?.a
      if (start === undefined) return undefined
      const arc =
        (arcs[segmentIndex] ?? 0) +
        Math.abs(point.x - start.x) +
        Math.abs(point.y - start.y)
      return end === 0 ? arc : (arcs.at(-1) ?? 0) - arc
    })
    if (lengthsFromPort.includes(undefined)) return false
    const key = `${first.edgeIndex}:${second.edgeIndex}:${port}`
    const trunkLength =
      trunkLengthByKey.get(key) ?? getTrunkLength({ state, ends })
    trunkLengthByKey.set(key, trunkLength)
    return lengthsFromPort.every(
      (length = 0) => length <= trunkLength + geometryTolerance,
    )
  })
}

interface PortEnd {
  edgeIndex: number
  end: number
}

interface GetTrunkLengthInput {
  state: RouteState
  ends: PortEnd[]
}

function getTrunkLength({ state, ends }: GetTrunkLengthInput) {
  const [first = [], second = []] = ends.map(({ edgeIndex, end }) => {
    const points = state.pointsByEdge[edgeIndex] ?? []
    return end === 0 ? points : points.toReversed()
  })
  return getCommonPrefix({ first, second })?.length ?? 0
}

export function getSegmentBox({ a, b }: Segment): Box {
  return {
    minX: Math.min(a.x, b.x),
    maxX: Math.max(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxY: Math.max(a.y, b.y),
  }
}

interface Contact {
  point: Point
  isProper: boolean
}

function getContact(
  first: Segment,
  second: Segment | undefined,
): Contact | undefined {
  if (second === undefined) return undefined
  const isFirstHorizontal = isHorizontal(first)
  if (isFirstHorizontal === isHorizontal(second)) return undefined
  const h = isFirstHorizontal ? first : second
  const v = isFirstHorizontal ? second : first
  const x = v.a.x
  const y = h.a.y
  const distanceOutside = Math.max(
    Math.min(h.a.x, h.b.x) - x,
    x - Math.max(h.a.x, h.b.x),
    Math.min(v.a.y, v.b.y) - y,
    y - Math.max(v.a.y, v.b.y),
  )
  if (distanceOutside > geometryTolerance) return undefined
  return { point: { x, y }, isProper: distanceOutside < -geometryTolerance }
}

function isHorizontal({ a, b }: Segment) {
  return Math.abs(a.y - b.y) < geometryTolerance
}

function getCollinearOverlapPoint(
  first: Segment,
  second: Segment,
): Point | undefined {
  const isFirstHorizontal = isHorizontal(first)
  if (isFirstHorizontal !== isHorizontal(second)) return undefined
  const axis = isFirstHorizontal ? 'x' : 'y'
  const across = isFirstHorizontal ? 'y' : 'x'
  if (Math.abs(first.a[across] - second.a[across]) >= geometryTolerance)
    return undefined
  const high = Math.min(
    Math.max(first.a[axis], first.b[axis]),
    Math.max(second.a[axis], second.b[axis]),
  )
  const low = Math.max(
    Math.min(first.a[axis], first.b[axis]),
    Math.min(second.a[axis], second.b[axis]),
  )
  if (high - low <= geometryTolerance) return undefined
  const middle = (low + high) / 2
  return isFirstHorizontal
    ? { x: middle, y: first.a.y }
    : { x: first.a.x, y: middle }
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

function doesSegmentOverlapZone({ a, b }: Segment, zone: Rect) {
  const inset = geometryTolerance / 2
  const overlapsX =
    Math.max(
      zone.x + inset - Math.max(a.x, b.x),
      Math.min(a.x, b.x) - (zone.x + zone.width - inset),
    ) < 0
  return overlapsX
    ? Math.max(
        zone.y - Math.max(a.y, b.y),
        Math.min(a.y, b.y) - (zone.y + zone.height),
      ) <= 0
    : false
}
