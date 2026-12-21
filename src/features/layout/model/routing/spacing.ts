import { uniqBy } from 'es-toolkit'
import { match } from 'ts-pattern'

import {
  Axis,
  type AxisSegment,
  geometryTolerance,
  getAxisSegments,
  getPointKey,
  getSegmentLength,
  isSamePoint,
  type Point,
  type Positions,
  type Segment,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { type Crossing, getCrossings, hasHop } from './hops'
import { getSplits, type Split } from './junctions'
import { edgeDrawing, minMarkDistance, type RoutedEdge } from './model'
import { getPortsByEdge } from './ports'
import {
  applyMoves,
  getRuleCounts,
  isMovableSegment,
  keepsRouteRules,
} from './route-rules'
import {
  type Box,
  type ChangedSegment,
  doBoxesOverlap,
  getAxisSegmentBox,
  getBundleTrack,
  getChangedSegments,
  getMovedState,
  getPointsBox,
  getRouteContext,
  getRouteState,
  getSegmentBox,
  type RouteContext,
  type RouteState,
} from './route-state'

const maxSpacingPasses = 3
const offsetStep = 2
const maxOffset = 24
const triedOffsetsPerSide = 3
const regionReach =
  Math.max(...Object.values(minMarkDistance)) + edgeDrawing.cornerRadius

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

interface Marker {
  segment: Segment
}

type Conflict =
  | { kind: MarkConflictKind.JunctionMarker; dot: Dot; marker: Marker }
  | { kind: MarkConflictKind.JunctionCrossing; dot: Dot; crossing: Crossing }
  | {
      kind: MarkConflictKind.CrossingMarker
      crossing: Crossing
      marker: Marker
    }

interface MarkShift {
  shiftDot: (point: Point) => Point
  shiftCrossing: (point: Point) => Point
}

interface ConflictView {
  at: Point
  marks: Point[]
  splits: Split[]
  crossingSegments: AxisSegment[]
  isClearedBy: (shift: MarkShift) => boolean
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
  const context = getRouteContext({ schema, positions, edges })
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
          region: expandBox(getPointsBox(getConflictView(conflict).marks)),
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
  return getConflicts(getEdgeMarks({ context, state })).map((conflict) => ({
    kind: conflict.kind,
    at: getConflictView(conflict).at,
  }))
}

function getConflicts({ dots, crossings, markers }: EdgeMarks) {
  const conflicts: Conflict[] = []
  for (const dot of dots) {
    for (const marker of markers)
      if (isJunctionNearMarker(dot.point, marker.segment))
        conflicts.push({ kind: MarkConflictKind.JunctionMarker, dot, marker })
    for (const crossing of crossings)
      if (isJunctionNearCrossing(dot.point, crossing.point))
        conflicts.push({
          kind: MarkConflictKind.JunctionCrossing,
          dot,
          crossing,
        })
  }
  for (const crossing of crossings)
    for (const marker of markers)
      if (isCrossingNearMarker(crossing.point, marker.segment))
        conflicts.push({
          kind: MarkConflictKind.CrossingMarker,
          crossing,
          marker,
        })
  return conflicts
}

function getConflictView(conflict: Conflict): ConflictView {
  return match(conflict)
    .with({ kind: MarkConflictKind.JunctionMarker }, ({ dot, marker }) => ({
      at: dot.point,
      marks: [dot.point, marker.segment.a],
      splits: [dot.split],
      crossingSegments: [],
      isClearedBy: ({ shiftDot }: MarkShift) =>
        !isJunctionNearMarker(shiftDot(dot.point), marker.segment),
    }))
    .with({ kind: MarkConflictKind.JunctionCrossing }, ({ dot, crossing }) => ({
      at: dot.point,
      marks: [dot.point, crossing.point],
      splits: [dot.split],
      crossingSegments: crossing.segments,
      isClearedBy: ({ shiftDot, shiftCrossing }: MarkShift) =>
        !isJunctionNearCrossing(
          shiftDot(dot.point),
          shiftCrossing(crossing.point),
        ),
    }))
    .with(
      { kind: MarkConflictKind.CrossingMarker },
      ({ crossing, marker }) => ({
        at: crossing.point,
        marks: [crossing.point, marker.segment.a],
        splits: [],
        crossingSegments: crossing.segments,
        isClearedBy: ({ shiftCrossing }: MarkShift) =>
          !isCrossingNearMarker(shiftCrossing(crossing.point), marker.segment),
      }),
    )
    .exhaustive()
}

function getConflictKey(conflict: Conflict) {
  return [
    conflict.kind,
    ...getConflictView(conflict).marks.map((point) => getPointKey(point)),
  ].join(':')
}

function isJunctionNearMarker(dot: Point, marker: Segment) {
  return getDistanceToSegment(dot, marker) < minMarkDistance.junctionToMarker
}

function isJunctionNearCrossing(dot: Point, crossing: Point) {
  return (
    getSegmentLength({ a: dot, b: crossing }) <
    minMarkDistance.junctionToCrossing
  )
}

function isCrossingNearMarker(crossing: Point, marker: Segment) {
  return (
    getDistanceToSegment(crossing, marker) < minMarkDistance.crossingToMarker
  )
}

interface GetSpacingStateInput {
  context: Pick<RouteContext, 'portsByEdge'>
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
  context: Pick<RouteContext, 'portsByEdge'>
  state: SpacingState
  region?: Box | undefined
}

function getEdgeMarks({
  context,
  state: { route: state, splitsByPort },
  region,
}: GetEdgeMarksInput): EdgeMarks {
  const isNear = (box: Box | undefined) =>
    region === undefined ? true : doBoxesOverlap(region, box)
  const isNearPoint = (point: Point) => isNear(getPointsBox([point]))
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

  const nearEdges = new Set(edgeIndexes)
  const { horizontal, vertical } = getAxisSegments(
    state.segmentsByEdge.map((segments, edgeIndex) =>
      nearEdges.has(edgeIndex) ? segments : [],
    ),
  )
  const isNearSegment = (segment: AxisSegment) =>
    isNear(getAxisSegmentBox(segment))
  const { crossings, points } = getCrossings({
    portsByEdge: context.portsByEdge,
    horizontal: horizontal.filter(isNearSegment),
    vertical: vertical.filter(isNearSegment),
  })

  const ports = new Set(
    edgeIndexes.flatMap((edgeIndex) => context.portsByEdge[edgeIndex] ?? []),
  )
  const dots = [...ports]
    .flatMap((port) => splitsByPort.get(port) ?? [])
    .filter(({ dot }) => isNearPoint(dot))
    .map((split) => ({ point: split.dot, split }))

  return {
    dots,
    crossings: crossings.filter(({ point }) => isNearPoint(point)),
    markers: [...markersByKey.values()],
    crossingCount: points.filter((point) => isNearPoint(point)).length,
  }
}

function countUnbridged({ crossings }: EdgeMarks) {
  return crossings.filter((crossing) => !hasHop(crossing)).length
}

function getMarkerSegments(points: Point[]): Segment[] {
  return [
    [points[0], points[1]],
    [points.at(-1), points.at(-2)],
  ].flatMap(([end, next]) => {
    if (end === undefined || next === undefined) return []
    const length = getSegmentLength({ a: end, b: next })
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
  context: RouteContext
  state: SpacingState
  conflict: Conflict
}

function resolveConflict({ context, state, conflict }: ResolveConflictInput) {
  const view = getConflictView(conflict)
  const tries = getConflictMoves({ context, state: state.route, view })
    .flatMap((move) =>
      getResolvingOffsets({ view, move }).map((offset) => ({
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
  context: RouteContext
  state: RouteState
  view: ConflictView
}

function getConflictMoves({ context, state, view }: GetConflictMovesInput) {
  const branchMoves = view.splits.flatMap((split) => {
    const move = getBranchMove({ context, state, split })
    return move === undefined ? [] : [move]
  })
  const movesByKey = new Map<string, Move>()
  for (const segment of view.crossingSegments) {
    const move = getTrackMove({ context, state, segment })
    if (move === undefined) continue
    const key = move.members
      .map(({ edgeIndex, segmentIndex }) => `${edgeIndex}:${segmentIndex}`)
      .toSorted()
      .join(' ')
    if (!movesByKey.has(key)) movesByKey.set(key, move)
  }
  return [...branchMoves, ...movesByKey.values()]
}

interface GetBranchMoveInput {
  context: RouteContext
  state: RouteState
  split: Split
}

function getBranchMove({
  context,
  state,
  split,
}: GetBranchMoveInput): Move | undefined {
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
    return [{ edgeIndex, segmentIndex, axis, fixed }]
  })
  if (branches.length === 0) return undefined
  const bundled = branches.flatMap(
    (branch) =>
      getBundleTrack({ context, state, segment: branch })?.segments ?? [],
  )
  const members = uniqBy(
    [
      ...branches,
      ...bundled.map(({ edgeIndex, segmentIndex, fixed: trackFixed }) => ({
        edgeIndex,
        segmentIndex,
        axis,
        fixed: trackFixed,
      })),
    ],
    ({ edgeIndex, segmentIndex }) => `${edgeIndex}:${segmentIndex}`,
  )
  return members.every((member) => isMovableSegment({ state, segment: member }))
    ? { kind: MoveKind.Branches, members, direction: split.direction }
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
    length += getSegmentLength({ a: previous, b: corner })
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
  context: RouteContext
  state: RouteState
  segment: AxisSegment
}

function getTrackMove({
  context,
  state,
  segment,
}: GetTrackMoveInput): Move | undefined {
  const track = getBundleTrack({ context, state, segment })
  if (track === undefined) return undefined
  const isMovable = track.segments.every((member) =>
    isMovableSegment({ state, segment: member }),
  )
  if (!isMovable) return undefined
  return {
    kind: MoveKind.Track,
    members: track.segments.map(({ edgeIndex, segmentIndex, fixed }) => ({
      edgeIndex,
      segmentIndex,
      axis: segment.axis,
      fixed,
    })),
    direction: segment.axis === Axis.Vertical ? { x: 1, y: 0 } : { x: 0, y: 1 },
  }
}

interface GetResolvingOffsetsInput {
  view: ConflictView
  move: Move
}

function getResolvingOffsets({ view, move }: GetResolvingOffsetsInput) {
  const steps = Array.from(
    { length: maxOffset / offsetStep },
    (_, index) => (index + 1) * offsetStep,
  )
  return [1, -1].flatMap((sign) =>
    steps
      .map((step) => sign * step)
      .filter((offset) => view.isClearedBy(getMarkShift({ move, offset })))
      .slice(0, triedOffsetsPerSide),
  )
}

interface GetMarkShiftInput {
  move: Move
  offset: number
}

function getMarkShift({ move, offset }: GetMarkShiftInput): MarkShift {
  const shift = (point: Point) => ({
    x: point.x + move.direction.x * offset,
    y: point.y + move.direction.y * offset,
  })
  return move.kind === MoveKind.Branches
    ? { shiftDot: shift, shiftCrossing: keepPoint }
    : { shiftDot: keepPoint, shiftCrossing: shift }
}

function keepPoint(point: Point) {
  return point
}

interface GetMovedRoutesInput {
  context: RouteContext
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
  const movedByEdge = applyMoves({
    state,
    moves: move.members.map(({ edgeIndex, segmentIndex, axis, fixed }) => ({
      edgeIndex,
      segmentIndex,
      axis,
      to:
        fixed +
        (axis === Axis.Vertical ? move.direction.x : move.direction.y) * offset,
    })),
  })
  if (movedByEdge === undefined) return undefined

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

  const [countsBefore, countsAfter] = [state, after.route].map((current) =>
    getRuleCounts({ context, state: current, changed }),
  )
  if (countsBefore === undefined || countsAfter === undefined) return undefined
  const keepsMarks = [
    countUnbridged(marksAfter) - countUnbridged(marksBefore),
    marksAfter.crossingCount - marksBefore.crossingCount,
    countsAfter.nearParallels - countsBefore.nearParallels,
  ].every((change) => change <= 0)
  if (!keepsMarks) return undefined

  return keepsRouteRules({ before: countsBefore, after: countsAfter })
    ? after
    : undefined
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
  return getSegmentLength({ a: point, b: { x: a.x + t * dx, y: a.y + t * dy } })
}
