import {
  type AxisSegment,
  geometryTolerance,
  getAxisSegments,
  type Positions,
  type Segment,
} from '#src/features/layout/model/geometry/index'
import type { Schema } from '#src/features/schema/index'

import { type RoutedEdge, routingConfig } from './model'
import { haveCommonPort } from './ports'
import {
  applyMoves,
  getContact,
  getRuleCounts,
  isMovableSegment,
  keepsRouteRules,
} from './route-rules'
import {
  type Box,
  type ChangedSegment,
  doBoxesOverlap,
  getChangedSegments,
  getMovedState,
  getRouteContext,
  getRouteState,
  getTracks,
  type RouteContext,
  type RouteState,
  type Track,
} from './route-state'

const maxSwapPasses = 4
const maxChannelSpacing = 1.5 * routingConfig.idealNudgingDistance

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
  const context = getRouteContext({ schema, positions, edges })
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

interface RunSwapPassInput {
  context: RouteContext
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
    const movedByEdge = applyMoves({ state, moves: getSwapMoves(candidate) })
    if (movedByEdge === undefined) continue
    const swappedState = getMovedState({ state, movedByEdge })
    if (
      !isBetterSwap({
        context,
        before: state,
        after: swappedState,
        changed: getChangedSegments([
          ...candidate.first.segments,
          ...candidate.second.segments,
        ]),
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

interface GetSwapCandidatesInput {
  context: RouteContext
  state: RouteState
}

function getSwapCandidates({ context, state }: GetSwapCandidatesInput) {
  const { segmentsByEdge } = state
  const candidates: SwapCandidate[] = []

  for (const segments of Object.values(getAxisSegments(segmentsByEdge))) {
    const tracks = getTracks(segments).filter((track) =>
      isSwappableTrack({ context, state, track }),
    )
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

interface IsSwappableTrackInput {
  context: RouteContext
  state: RouteState
  track: Track
}

function isSwappableTrack({ context, state, track }: IsSwappableTrackInput) {
  return track.segments.every((segment) =>
    isMovableSegment({ state, segment })
      ? track.segments.every((other) =>
          haveCommonPort(
            context.portsByEdge[segment.edgeIndex],
            context.portsByEdge[other.edgeIndex],
          ),
        )
      : false,
  )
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

function getSwapMoves({ first, second }: SwapCandidate) {
  return [
    ...getTrackMoves({ segments: first.segments, to: second.fixed }),
    ...getTrackMoves({ segments: second.segments, to: first.fixed }),
  ]
}

interface GetTrackMovesInput {
  segments: AxisSegment[]
  to: number
}

function getTrackMoves({ segments, to }: GetTrackMovesInput) {
  return segments.map(({ edgeIndex, segmentIndex, axis }) => ({
    edgeIndex,
    segmentIndex,
    axis,
    to,
  }))
}

interface IsBetterSwapInput {
  context: RouteContext
  before: RouteState
  after: RouteState
  changed: ChangedSegment[]
}

function isBetterSwap({ context, before, after, changed }: IsBetterSwapInput) {
  const old = getRuleCounts({ context, state: before, changed })
  const next = getRuleCounts({ context, state: after, changed })
  if (next.crossings >= old.crossings) return false
  return keepsRouteRules({ before: old, after: next })
}
