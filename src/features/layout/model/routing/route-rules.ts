import {
  Axis,
  doesSegmentEnterRect,
  geometryTolerance,
  getPointKey,
  getSegmentAxis,
  getSegments,
  isAxisAligned,
  type Point,
  type Rect,
  type Segment,
} from '#src/features/layout/model/geometry/index'

import { routingConfig } from './model'
import { simplifyPolyline } from './polyline'
import { getCommonPrefix } from './prefix'
import {
  type ChangedSegment,
  doBoxesOverlap,
  getSegmentBox,
  type RouteContext,
  type RouteState,
} from './route-state'

const minJogLength = routingConfig.idealNudgingDistance / 2

interface SegmentMove extends ChangedSegment {
  axis: Axis
  to: number
}

export interface RuleCounts {
  crossings: number
  contacts: number
  shared: number
  throughTables: number
  zoneIntrusions: number
  nearParallels: number
}

interface IsMovableSegmentInput {
  state: RouteState
  segment: ChangedSegment
}

export function isMovableSegment({ state, segment }: IsMovableSegmentInput) {
  const count = state.segmentsByEdge[segment.edgeIndex]?.length ?? 0
  return segment.segmentIndex > 0 ? segment.segmentIndex < count - 1 : false
}

interface ApplyMovesInput {
  state: RouteState
  moves: SegmentMove[]
}

export function applyMoves({ state, moves }: ApplyMovesInput) {
  const movedByEdge = new Map<number, Point[]>()
  for (const move of moves) {
    if (!isMovableSegment({ state, segment: move })) return undefined
    const points =
      movedByEdge.get(move.edgeIndex) ?? state.pointsByEdge[move.edgeIndex]
    if (points === undefined) return undefined
    const moved = moveSegment({ points, move })
    if (moved === undefined) return undefined
    movedByEdge.set(move.edgeIndex, moved)
  }
  return [...movedByEdge.values()].every((points) => keepsShape(points))
    ? movedByEdge
    : undefined
}

interface MoveSegmentInput {
  points: Point[]
  move: SegmentMove
}

function moveSegment({ points, move }: MoveSegmentInput) {
  const index = move.segmentIndex
  const moved = points.map((point, pointIndex) =>
    [index, index + 1].includes(pointIndex)
      ? move.axis === Axis.Vertical
        ? { x: move.to, y: point.y }
        : { x: point.x, y: move.to }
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

function keepsShape(points: Point[]) {
  return [
    simplifyPolyline(points).length === points.length,
    getSegments(points).every((segment) => isAxisAligned(segment)),
  ].every(Boolean)
}

interface KeepsRouteRulesInput {
  before: RuleCounts
  after: RuleCounts
}

export function keepsRouteRules({ before, after }: KeepsRouteRulesInput) {
  return [
    after.contacts - before.contacts,
    after.shared - before.shared,
    after.throughTables - before.throughTables,
    after.zoneIntrusions - before.zoneIntrusions,
  ].every((change) => change <= 0)
}

interface GetRuleCountsInput {
  context: RouteContext
  state: RouteState
  changed: ChangedSegment[]
}

export function getRuleCounts({
  context,
  state,
  changed,
}: GetRuleCountsInput): RuleCounts {
  const { segmentsByEdge, zonesByEdge, boxesByEdge } = state
  const crossingPoints = new Set<string>()
  const trunkLengthByKey = new Map<string, number>()
  const counts = {
    contacts: 0,
    shared: 0,
    throughTables: 0,
    zoneIntrusions: 0,
    nearParallels: 0,
  }

  for (const { edgeIndex, segmentIndex } of changed) {
    const segment = segmentsByEdge[edgeIndex]?.[segmentIndex]
    if (segment === undefined) continue
    const box = getSegmentBox(segment)
    counts.throughTables += context.rects.filter((rect) =>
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
          crossingPoints.add(getPointKey(contact.point))
        else if (
          contact !== undefined
            ? isForeignAt(contact.point, otherSegmentIndex)
            : false
        )
          counts.contacts += 1
        const overlap = getCollinearOverlapPoint(segment, other)
        if (
          overlap !== undefined
            ? isForeignAt(overlap, otherSegmentIndex)
            : false
        )
          counts.shared += 1
        if (isNearParallel(segment, other)) counts.nearParallels += 1
      })
      const ownPorts = context.portsByEdge[edgeIndex] ?? []
      const otherPorts = context.portsByEdge[otherIndex] ?? []
      for (const zone of zonesByEdge[otherIndex] ?? []) {
        if (ownPorts.includes(otherPorts[zone.end] ?? '')) continue
        if (doesSegmentOverlapZone(segment, zone.rect))
          counts.zoneIntrusions += 1
      }
    })
  }
  return { ...counts, crossings: crossingPoints.size }
}

interface IsOnCommonTrunkInput {
  context: RouteContext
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

interface Contact {
  point: Point
  isProper: boolean
}

export function getContact(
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

function isNearParallel(first: Segment, second: Segment) {
  const isFirstVertical = isVertical(first)
  if (isFirstVertical !== isVertical(second)) return false
  const [along, across] = isFirstVertical
    ? (['y', 'x'] as const)
    : (['x', 'y'] as const)
  const gap = Math.abs(first.a[across] - second.a[across])
  const isClose = gap >= geometryTolerance ? gap < minJogLength : false
  if (!isClose) return false
  const overlap =
    Math.min(
      Math.max(first.a[along], first.b[along]),
      Math.max(second.a[along], second.b[along]),
    ) -
    Math.max(
      Math.min(first.a[along], first.b[along]),
      Math.min(second.a[along], second.b[along]),
    )
  return overlap > geometryTolerance
}

function isVertical(segment: Segment) {
  return getSegmentAxis(segment) === Axis.Vertical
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
