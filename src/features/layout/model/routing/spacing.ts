import { match } from 'ts-pattern'

import {
  geometryTolerance,
  isSamePoint,
  type Point,
  type Positions,
  type Segment,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { getSplits, type Split } from './junctions'
import { edgeDrawing, minMarkDistance, type RoutedEdge } from './model'
import { getPortsByEdge, haveCommonPort } from './ports'
import {
  Axis,
  type Box,
  type ChangedSegment,
  type ChannelSegment,
  doBoxesOverlap,
  getMovedState,
  getRouteState,
  getSegmentBox,
  getSwapContext,
  getSwapCost,
  keepsShape,
  minJogLength,
  moveSegment,
  type RouteState,
  type SwapContext,
} from './reorder'

const maxSpacingPasses = 3
const offsetStep = 2
const maxOffset = 24
const triedOffsetsPerSide = 3
const regionReach =
  Math.max(...Object.values(minMarkDistance)) + edgeDrawing.cornerRadius
const hopClearance = edgeDrawing.cornerRadius + 2 * edgeDrawing.hopRadius

export enum MarkConflictKind {
  JunctionMarker = 'junction-marker',
  JunctionCrossing = 'junction-crossing',
  CrossingMarker = 'crossing-marker',
}

export interface MarkConflict {
  kind: MarkConflictKind
  at: Point
}

interface Dot {
  point: Point
  split: Split
}

interface Crossing {
  point: Point
  segments: ChannelSegment[]
  passesStraight: boolean
  hasHopRoom: boolean
}

interface Marker {
  segment: Segment
}

interface Conflict {
  kind: MarkConflictKind
  at: Point
  dot?: Dot
  crossing?: Crossing
  marker?: Marker
}

interface EdgeMarks {
  dots: Dot[]
  crossings: Crossing[]
  markers: Marker[]
  crossingCount: number
}

interface MoveMember extends ChangedSegment {
  axis: Axis
  fixed: number
}

enum MoveKind {
  Branches = 'branches',
  Track = 'track',
}

interface Move {
  kind: MoveKind
  members: MoveMember[]
  direction: Point
}

interface SpacingState {
  route: RouteState
  splitsByPort: Map<string, Split[]>
}

interface SpaceEdgeMarksInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

export function spaceEdgeMarks({
  schema,
  positions,
  edges,
}: SpaceEdgeMarksInput): RoutedEdge[] {
  const context = getSwapContext({ schema, positions, edges })
  let state = getSpacingState({
    context,
    route: getRouteState(edges.map(({ points }) => points)),
  })
  const triedKeys = new Set<string>()
  for (let pass = 0; pass < maxSpacingPasses; pass += 1) {
    const pending = getConflicts(getEdgeMarks({ context, state })).filter(
      (conflict) => !triedKeys.has(getConflictKey(conflict)),
    )
    if (pending.length === 0) break
    for (const conflict of pending) {
      const key = getConflictKey(conflict)
      triedKeys.add(key)
      const current = getConflicts(
        getEdgeMarks({
          context,
          state,
          region: getConflictRegion(conflict),
        }),
      ).find((candidate) => getConflictKey(candidate) === key)
      if (current === undefined) continue
      state = resolveConflict({ context, state, conflict: current }) ?? state
    }
  }

  return edges.map((edge, edgeIndex) => {
    const points = state.route.pointsByEdge[edgeIndex]
    if (points === undefined) return edge
    return points === edge.points ? edge : { ...edge, points }
  })
}

interface GetMarkConflictsInput {
  schema: Schema
  edges: RoutedEdge[]
}

export function getMarkConflicts({
  schema,
  edges,
}: GetMarkConflictsInput): MarkConflict[] {
  const context = { portsByEdge: getPortsByEdge({ schema, edges }) }
  const state = getSpacingState({
    context,
    route: getRouteState(edges.map(({ points }) => points)),
  })
  return getConflicts(getEdgeMarks({ context, state })).map(({ kind, at }) => ({
    kind,
    at,
  }))
}

function getConflicts({ dots, crossings, markers }: EdgeMarks) {
  const conflicts: Conflict[] = []
  for (const dot of dots) {
    for (const marker of markers)
      if (isJunctionNearMarker(dot.point, marker.segment))
        conflicts.push({
          kind: MarkConflictKind.JunctionMarker,
          at: dot.point,
          dot,
          marker,
        })
    for (const crossing of crossings)
      if (isJunctionNearCrossing(dot.point, crossing.point))
        conflicts.push({
          kind: MarkConflictKind.JunctionCrossing,
          at: dot.point,
          dot,
          crossing,
        })
  }
  for (const crossing of crossings)
    for (const marker of markers)
      if (isCrossingNearMarker(crossing.point, marker.segment))
        conflicts.push({
          kind: MarkConflictKind.CrossingMarker,
          at: crossing.point,
          crossing,
          marker,
        })
  return conflicts
}

function isJunctionNearMarker(dot: Point, marker: Segment) {
  return getDistanceToSegment(dot, marker) < minMarkDistance.junctionToMarker
}

function isJunctionNearCrossing(dot: Point, crossing: Point) {
  return getDistance(dot, crossing) < minMarkDistance.junctionToCrossing
}

function isCrossingNearMarker(crossing: Point, marker: Segment) {
  return (
    getDistanceToSegment(crossing, marker) < minMarkDistance.crossingToMarker
  )
}

function getConflictKey({ kind, dot, crossing, marker }: Conflict) {
  return [
    kind,
    ...[dot?.point, crossing?.point, marker?.segment.a].map((point) =>
      point === undefined ? '' : getPointKey(point),
    ),
  ].join(':')
}

function getConflictRegion({ dot, crossing, marker }: Conflict) {
  return expandBox(
    getPointsBox(
      [dot?.point, crossing?.point, marker?.segment.a].flatMap((point) =>
        point === undefined ? [] : [point],
      ),
    ),
  )
}

function getPointKey({ x, y }: Point) {
  return `${Math.round(x)},${Math.round(y)}`
}

interface GetSpacingStateInput {
  context: Pick<SwapContext, 'portsByEdge'>
  route: RouteState
  previous?: SpacingState | undefined
  movedEdges?: number[] | undefined
}

function getSpacingState({
  context,
  route,
  previous,
  movedEdges,
}: GetSpacingStateInput): SpacingState {
  const ports =
    movedEdges === undefined
      ? undefined
      : new Set(
          movedEdges.flatMap(
            (edgeIndex) => context.portsByEdge[edgeIndex] ?? [],
          ),
        )
  const splitsByPort = new Map(
    [...(previous?.splitsByPort ?? [])].filter(
      ([port]) => ports?.has(port) === false,
    ),
  )
  for (const port of ports ?? []) splitsByPort.set(port, [])
  for (const split of getSplits({
    portsByEdge: context.portsByEdge,
    pointsByEdge: route.pointsByEdge,
    ports,
  }))
    splitsByPort.set(split.port, [
      ...(splitsByPort.get(split.port) ?? []),
      split,
    ])
  return { route, splitsByPort }
}

interface GetEdgeMarksInput {
  context: Pick<SwapContext, 'portsByEdge'>
  state: SpacingState
  region?: Box | undefined
}

function getEdgeMarks({
  context,
  state: { route: state, splitsByPort },
  region,
}: GetEdgeMarksInput) {
  const isNear = (box: Box | undefined) =>
    region === undefined ? true : doBoxesOverlap(region, box)
  const edgeIndexes = state.pointsByEdge.flatMap((_, edgeIndex) =>
    isNear(state.boxesByEdge[edgeIndex]) ? [edgeIndex] : [],
  )

  const markersByKey = new Map<string, Marker>()
  for (const edgeIndex of edgeIndexes)
    for (const segment of getMarkerSegments(
      state.pointsByEdge[edgeIndex] ?? [],
    )) {
      const key = `${getPointKey(segment.a)}:${getPointKey(segment.b)}`
      if (!markersByKey.has(key) ? isNear(getSegmentBox(segment)) : false)
        markersByKey.set(key, { segment })
    }
  const markers = [...markersByKey.values()]

  const segments = edgeIndexes.flatMap((edgeIndex) =>
    getChannelSegments({
      segments: state.segmentsByEdge[edgeIndex] ?? [],
      edgeIndex,
    }).filter((segment) => isNear(getChannelSegmentBox(segment))),
  )
  const horizontal = segments.filter(({ axis }) => axis === Axis.Horizontal)
  const vertical = segments.filter(({ axis }) => axis === Axis.Vertical)
  const crossingsByKey = new Map<string, Crossing>()
  const crossingKeys = new Set<string>()
  for (const h of horizontal)
    for (const v of vertical) {
      if (h.edgeIndex === v.edgeIndex) continue
      const point = { x: v.fixed, y: h.fixed }
      const clearances = [
        { at: point.x, segment: h },
        { at: point.y, segment: v },
      ].map(({ at, segment }) => Math.min(at - segment.start, segment.end - at))
      if (!clearances.every((clearance) => clearance > geometryTolerance))
        continue
      if (
        !isNear({ minX: point.x, maxX: point.x, minY: point.y, maxY: point.y })
      )
        continue
      const key = getPointKey(point)
      crossingKeys.add(key)
      if (
        haveCommonPort(
          context.portsByEdge[h.edgeIndex],
          context.portsByEdge[v.edgeIndex],
        )
      )
        continue
      const crossing = crossingsByKey.get(key) ?? {
        point,
        segments: [],
        passesStraight: false,
        hasHopRoom: false,
      }
      crossing.segments.push(h, v)
      crossing.passesStraight = clearances.every(
        (clearance) => clearance >= edgeDrawing.cornerRadius,
      )
        ? true
        : crossing.passesStraight
      crossing.hasHopRoom = clearances.some(
        (clearance) => clearance >= hopClearance,
      )
        ? true
        : crossing.hasHopRoom
      crossingsByKey.set(key, crossing)
    }

  const ports = new Set(
    edgeIndexes.flatMap((edgeIndex) => context.portsByEdge[edgeIndex] ?? []),
  )
  const dots = [...ports]
    .flatMap((port) => splitsByPort.get(port) ?? [])
    .filter(({ dot }) =>
      isNear({ minX: dot.x, maxX: dot.x, minY: dot.y, maxY: dot.y }),
    )
    .map((split) => ({ point: split.dot, split }))

  return {
    dots,
    crossings: [...crossingsByKey.values()],
    markers,
    crossingCount: crossingKeys.size,
  } satisfies EdgeMarks
}

function countUnbridged({ crossings }: EdgeMarks) {
  return crossings.filter(({ passesStraight, hasHopRoom }) =>
    passesStraight ? !hasHopRoom : true,
  ).length
}

interface GetChannelSegmentsInput {
  segments: Segment[]
  edgeIndex: number
}

function getChannelSegments({
  segments,
  edgeIndex,
}: GetChannelSegmentsInput): ChannelSegment[] {
  return segments.flatMap(({ a, b }, segmentIndex) => {
    const isHorizontal = Math.abs(a.y - b.y) < geometryTolerance
    const isVertical = Math.abs(a.x - b.x) < geometryTolerance
    if (isHorizontal === isVertical) return []
    return [
      isHorizontal
        ? {
            edgeIndex,
            segmentIndex,
            axis: Axis.Horizontal,
            fixed: a.y,
            start: Math.min(a.x, b.x),
            end: Math.max(a.x, b.x),
          }
        : {
            edgeIndex,
            segmentIndex,
            axis: Axis.Vertical,
            fixed: a.x,
            start: Math.min(a.y, b.y),
            end: Math.max(a.y, b.y),
          },
    ]
  })
}

function getMarkerSegments(points: Point[]): Segment[] {
  return [
    [points[0], points[1]],
    [points.at(-1), points.at(-2)],
  ].flatMap(([end, next]) => {
    if (end === undefined || next === undefined) return []
    const length = getDistance(end, next)
    if (length < geometryTolerance) return []
    const reach = Math.min(edgeDrawing.markerLength, length) / length
    return [
      {
        a: end,
        b: {
          x: end.x + (next.x - end.x) * reach,
          y: end.y + (next.y - end.y) * reach,
        },
      },
    ]
  })
}

interface ResolveConflictInput {
  context: SwapContext
  state: SpacingState
  conflict: Conflict
}

function resolveConflict({ context, state, conflict }: ResolveConflictInput) {
  const tries = getConflictMoves({ context, state: state.route, conflict })
    .flatMap((move) =>
      getResolvingOffsets({ conflict, move }).map((offset) => ({
        move,
        offset,
      })),
    )
    .toSorted((a, b) => Math.abs(a.offset) - Math.abs(b.offset))
  for (const { move, offset } of tries) {
    const moved = getMovedRoutes({ context, state, move, offset })
    if (moved !== undefined) return moved
  }
  return undefined
}

interface GetConflictMovesInput {
  context: SwapContext
  state: RouteState
  conflict: Conflict
}

function getConflictMoves({ context, state, conflict }: GetConflictMovesInput) {
  const dotMove =
    conflict.dot === undefined
      ? undefined
      : getBranchMove({ context, state, split: conflict.dot.split })
  const movesByKey = new Map<string, Move>()
  for (const segment of conflict.crossing?.segments ?? []) {
    const move = getTrackMove({ context, state, segment })
    if (move === undefined) continue
    const key = move.members
      .map(({ edgeIndex, segmentIndex }) => `${edgeIndex}:${segmentIndex}`)
      .toSorted()
      .join(' ')
    if (!movesByKey.has(key)) movesByKey.set(key, move)
  }
  return [...(dotMove === undefined ? [] : [dotMove]), ...movesByKey.values()]
}

interface GetBranchMoveInput {
  context: Pick<SwapContext, 'portsByEdge'>
  state: RouteState
  split: Split
}

function getBranchMove({ context, state, split }: GetBranchMoveInput) {
  const axis =
    Math.abs(split.direction.x) > 0.5 ? Axis.Vertical : Axis.Horizontal
  const fixed = axis === Axis.Vertical ? split.point.x : split.point.y
  const branches = state.pointsByEdge.flatMap((points, edgeIndex) => {
    const end = context.portsByEdge[edgeIndex]?.indexOf(split.port) ?? -1
    if (end === -1) return []
    const index = getTurnIndex({
      path: end === 0 ? points : points.toReversed(),
      split,
    })
    if (index === undefined) return []
    const segmentIndex = end === 0 ? index : points.length - 2 - index
    return [
      {
        member: { edgeIndex, segmentIndex, axis, fixed },
        isMovable: [segmentIndex > 0, segmentIndex < points.length - 2].every(
          Boolean,
        ),
      },
    ]
  })
  if (branches.length === 0) return undefined
  return branches.every(({ isMovable }) => isMovable)
    ? {
        kind: MoveKind.Branches,
        members: branches.map(({ member }) => member),
        direction: split.direction,
      }
    : undefined
}

interface GetTurnIndexInput {
  path: Point[]
  split: Split
}

function getTurnIndex({ path, split }: GetTurnIndexInput) {
  let length = 0
  for (let index = 1; index < path.length - 1; index += 1) {
    const corner = path[index]
    const previous = path[index - 1]
    const next = path[index + 1]
    if (corner === undefined || previous === undefined || next === undefined)
      return undefined
    length += getDistance(previous, corner)
    if (length > split.length + geometryTolerance) return undefined
    if (!isSamePoint(corner, split.point)) continue
    const along =
      (next.x - corner.x) * split.direction.x +
      (next.y - corner.y) * split.direction.y
    return Math.abs(along) < geometryTolerance ? index : undefined
  }
  return undefined
}

interface GetTrackMoveInput {
  context: SwapContext
  state: RouteState
  segment: ChannelSegment
}

function getTrackMove({ context, state, segment }: GetTrackMoveInput) {
  const bundled = context.bundledByEdge[segment.edgeIndex] ?? new Set()
  const candidates = [...bundled].flatMap((edgeIndex) =>
    (state.segmentsByEdge[edgeIndex] ?? []).flatMap(
      ({ a, b }, segmentIndex) => {
        const isVertical = Math.abs(a.x - b.x) < geometryTolerance
        const isOnAxis =
          segment.axis === Axis.Vertical
            ? isVertical
            : Math.abs(a.y - b.y) < geometryTolerance
        if (!isOnAxis) return []
        const fixed = segment.axis === Axis.Vertical ? a.x : a.y
        if (Math.abs(fixed - segment.fixed) >= geometryTolerance) return []
        const [start, end] = (
          segment.axis === Axis.Vertical ? [a.y, b.y] : [a.x, b.x]
        ).toSorted((first, second) => first - second)
        return [
          { edgeIndex, segmentIndex, fixed, start: start ?? 0, end: end ?? 0 },
        ]
      },
    ),
  )
  const track = [
    candidates.find(({ edgeIndex, segmentIndex }) =>
      edgeIndex === segment.edgeIndex
        ? segmentIndex === segment.segmentIndex
        : false,
    ),
  ].flatMap((first) => (first === undefined ? [] : [first]))
  let isGrowing = true
  while (isGrowing) {
    isGrowing = false
    for (const candidate of candidates) {
      if (track.includes(candidate)) continue
      const touches = track.some(
        (member) =>
          Math.min(member.end, candidate.end) -
            Math.max(member.start, candidate.start) >=
          -geometryTolerance,
      )
      if (!touches) continue
      track.push(candidate)
      isGrowing = true
    }
  }
  const isMovable = track.every(({ edgeIndex, segmentIndex }) => {
    const count = state.segmentsByEdge[edgeIndex]?.length ?? 0
    return segmentIndex > 0 ? segmentIndex < count - 1 : false
  })
  if (!isMovable) return undefined
  return {
    kind: MoveKind.Track,
    members: track.map(({ edgeIndex, segmentIndex, fixed }) => ({
      edgeIndex,
      segmentIndex,
      axis: segment.axis,
      fixed,
    })),
    direction: segment.axis === Axis.Vertical ? { x: 1, y: 0 } : { x: 0, y: 1 },
  }
}

interface GetResolvingOffsetsInput {
  conflict: Conflict
  move: Move
}

function getResolvingOffsets({ conflict, move }: GetResolvingOffsetsInput) {
  const steps = Array.from(
    { length: maxOffset / offsetStep },
    (_, index) => (index + 1) * offsetStep,
  )
  return [1, -1].flatMap((sign) =>
    steps
      .map((step) => sign * step)
      .filter((offset) => isResolvedBy({ conflict, move, offset }))
      .slice(0, triedOffsetsPerSide),
  )
}

interface IsResolvedByInput {
  conflict: Conflict
  move: Move
  offset: number
}

function isResolvedBy({ conflict, move, offset }: IsResolvedByInput) {
  const shift = (point: Point) => ({
    x: point.x + move.direction.x * offset,
    y: point.y + move.direction.y * offset,
  })
  const movesDot = move.kind === MoveKind.Branches
  const dot = conflict.dot?.point
  const crossing = conflict.crossing?.point
  return !isTooClose({
    kind: conflict.kind,
    dot: dot === undefined ? undefined : movesDot ? shift(dot) : dot,
    crossing:
      crossing === undefined
        ? undefined
        : movesDot
          ? crossing
          : shift(crossing),
    marker: conflict.marker?.segment,
  })
}

interface IsTooCloseInput {
  kind: MarkConflictKind
  dot?: Point | undefined
  crossing?: Point | undefined
  marker?: Segment | undefined
}

function isTooClose({ kind, dot, crossing, marker }: IsTooCloseInput) {
  return match(kind)
    .with(MarkConflictKind.JunctionMarker, () =>
      dot === undefined || marker === undefined
        ? false
        : isJunctionNearMarker(dot, marker),
    )
    .with(MarkConflictKind.JunctionCrossing, () =>
      dot === undefined || crossing === undefined
        ? false
        : isJunctionNearCrossing(dot, crossing),
    )
    .with(MarkConflictKind.CrossingMarker, () =>
      crossing === undefined || marker === undefined
        ? false
        : isCrossingNearMarker(crossing, marker),
    )
    .exhaustive()
}

interface GetMovedRoutesInput {
  context: SwapContext
  state: SpacingState
  move: Move
  offset: number
}

function getMovedRoutes({
  context,
  state: spacing,
  move,
  offset,
}: GetMovedRoutesInput): SpacingState | undefined {
  const state = spacing.route
  const movedByEdge = new Map<number, Point[]>()
  for (const member of move.members) {
    const points =
      movedByEdge.get(member.edgeIndex) ?? state.pointsByEdge[member.edgeIndex]
    if (points === undefined) return undefined
    const shift =
      member.axis === Axis.Vertical ? move.direction.x : move.direction.y
    const moved = moveSegment({
      points,
      segment: member,
      to: member.fixed + shift * offset,
    })
    if (moved === undefined) return undefined
    movedByEdge.set(member.edgeIndex, moved)
  }
  if (![...movedByEdge.values()].every((points) => keepsShape(points)))
    return undefined

  const after = getSpacingState({
    context,
    route: getMovedState({ state, movedByEdge }),
    previous: spacing,
    movedEdges: [...movedByEdge.keys()],
  })
  const changed = getChangedSegments(move.members)
  const region = getRegion({ states: [state, after.route], changed })
  const [marksBefore, marksAfter] = [spacing, after].map((current) =>
    getEdgeMarks({ context, state: current, region }),
  )
  if (marksBefore === undefined || marksAfter === undefined) return undefined
  if (getConflicts(marksAfter).length >= getConflicts(marksBefore).length)
    return undefined

  const keepsMarks = [
    countUnbridged(marksAfter) - countUnbridged(marksBefore),
    marksAfter.crossingCount - marksBefore.crossingCount,
    countNearParallels({ state: after.route, changed }) -
      countNearParallels({ state, changed }),
  ].every((change) => change <= 0)
  if (!keepsMarks) return undefined

  const [costBefore, costAfter] = [state, after.route].map((current) =>
    getSwapCost({ context, state: current, changed }),
  )
  if (costBefore === undefined || costAfter === undefined) return undefined
  const keepsRules = [
    costAfter.contacts - costBefore.contacts,
    costAfter.shared - costBefore.shared,
    costAfter.throughTables - costBefore.throughTables,
    costAfter.zoneIntrusions - costBefore.zoneIntrusions,
  ].every((change) => change <= 0)
  return keepsRules ? after : undefined
}

function getChangedSegments(members: ChangedSegment[]) {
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

interface GetRegionInput {
  states: RouteState[]
  changed: ChangedSegment[]
}

function getRegion({ states, changed }: GetRegionInput) {
  return expandBox(
    getPointsBox(
      states.flatMap((state) =>
        changed.flatMap(({ edgeIndex, segmentIndex }) => {
          const segment = state.segmentsByEdge[edgeIndex]?.[segmentIndex]
          return segment === undefined ? [] : [segment.a, segment.b]
        }),
      ),
    ),
  )
}

function expandBox({ minX, maxX, minY, maxY }: Box): Box {
  return {
    minX: minX - regionReach,
    maxX: maxX + regionReach,
    minY: minY - regionReach,
    maxY: maxY + regionReach,
  }
}

interface CountNearParallelsInput {
  state: RouteState
  changed: ChangedSegment[]
}

function countNearParallels({ state, changed }: CountNearParallelsInput) {
  let count = 0
  for (const { edgeIndex, segmentIndex } of changed) {
    const segment = state.segmentsByEdge[edgeIndex]?.[segmentIndex]
    if (segment === undefined) continue
    const box = getSegmentBox(segment)
    state.segmentsByEdge.forEach((others, otherIndex) => {
      if (otherIndex === edgeIndex) return
      if (!doBoxesOverlap(box, state.boxesByEdge[otherIndex])) return
      for (const other of others) if (isNearParallel(segment, other)) count += 1
    })
  }
  return count
}

function isNearParallel(first: Segment, second: Segment) {
  const isFirstVertical = Math.abs(first.a.x - first.b.x) < geometryTolerance
  const isSecondVertical = Math.abs(second.a.x - second.b.x) < geometryTolerance
  if (isFirstVertical !== isSecondVertical) return false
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

function getChannelSegmentBox({
  axis,
  fixed,
  start,
  end,
}: ChannelSegment): Box {
  return axis === Axis.Vertical
    ? { minX: fixed, maxX: fixed, minY: start, maxY: end }
    : { minX: start, maxX: end, minY: fixed, maxY: fixed }
}

function getPointsBox(points: Point[]): Box {
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

function getDistance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

function getDistanceToSegment(point: Point, { a, b }: Segment) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(
          0,
          Math.min(
            1,
            ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared,
          ),
        )
  return getDistance(point, { x: a.x + t * dx, y: a.y + t * dy })
}
