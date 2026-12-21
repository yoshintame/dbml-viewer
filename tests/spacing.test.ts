import { describe, expect, test } from 'bun:test'

import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import {
  computeMetrics,
  getRouteLayout,
  type RoutedEdge,
} from '#src/features/layout/index'
import {
  getMarkConflicts,
  MarkConflictKind,
  spaceEdgeMarks,
} from '#src/features/layout/model/routing/index'
import { parseDbml } from '#src/features/schema/index'

import {
  makeRef,
  makeSchema,
  makeTable,
  positionsOf,
  sakilaLayout,
} from './support'

const schema = makeSchema({
  tables: ['a', 'b', 'c', 'd', 'e'].map((id) => makeTable(id)),
  refs: [
    makeRef({ id: 'r1', from: 'b', to: 'a' }),
    makeRef({ id: 'r2', from: 'c', to: 'a' }),
    makeRef({ id: 'r3', from: 'd', to: 'e' }),
  ],
})

const positions = positionsOf({
  a: { x: 0, y: 0 },
  b: { x: 600, y: -400 },
  c: { x: 600, y: 400 },
  d: { x: -600, y: -500 },
  e: { x: -600, y: 400 },
})

function getSplitEdges(splitX: number): RoutedEdge[] {
  return [
    {
      refId: 'r1',
      points: [
        { x: 600, y: -320 },
        { x: splitX, y: -320 },
        { x: splitX, y: 48 },
        { x: 200, y: 48 },
      ],
    },
    {
      refId: 'r2',
      points: [
        { x: 600, y: 480 },
        { x: splitX, y: 480 },
        { x: splitX, y: 48 },
        { x: 200, y: 48 },
      ],
    },
  ]
}

function getUnrelatedEdge(x: number): RoutedEdge {
  return {
    refId: 'r3',
    points: [
      { x: -400, y: -420 },
      { x, y: -420 },
      { x, y: 448 },
      { x: -400, y: 448 },
    ],
  }
}

function getBundledEdge(x: number): RoutedEdge {
  return {
    refId: 'r4',
    points: [
      { x: 600, y: -320 },
      { x, y: -320 },
      { x, y: -100 },
      { x: 0, y: -100 },
    ],
  }
}

function spaceMarks(edges: RoutedEdge[]) {
  return spaceEdgeMarks({ schema, positions, edges })
}

describe('spacing of junction dots, line jumps and end markers', () => {
  test('a split at the stub end moves out until its dot clears the end marker', () => {
    const edges = getSplitEdges(224)

    expect(getMarkConflicts({ schema, edges })).toStrictEqual([
      { kind: MarkConflictKind.JunctionMarker, at: { x: 215, y: 48 } },
    ])
    const spaced = spaceMarks(edges)
    expect(spaced).toStrictEqual(getSplitEdges(236))
    expect(getMarkConflicts({ schema, edges: spaced })).toStrictEqual([])
  })

  test('a line crossing next to an end marker moves out until its jump clears the marker', () => {
    const stub = {
      refId: 'r1',
      points: [
        { x: 600, y: -320 },
        { x: 300, y: -320 },
        { x: 300, y: 48 },
        { x: 200, y: 48 },
      ],
    }
    const edges = [stub, getUnrelatedEdge(224)]

    expect(getMarkConflicts({ schema, edges })).toStrictEqual([
      { kind: MarkConflictKind.CrossingMarker, at: { x: 224, y: 48 } },
    ])
    expect(spaceMarks(edges)).toStrictEqual([stub, getUnrelatedEdge(228)])
  })

  test('a split next to a line crossing slides along its trunk away from the crossing', () => {
    const edges = [...getSplitEdges(300), getUnrelatedEdge(285)]

    expect(getMarkConflicts({ schema, edges })).toStrictEqual([
      { kind: MarkConflictKind.JunctionCrossing, at: { x: 291, y: 48 } },
    ])
    const spaced = spaceMarks(edges)
    expect(spaced).toStrictEqual([...getSplitEdges(310), getUnrelatedEdge(285)])
    expect(getMarkConflicts({ schema, edges: spaced })).toStrictEqual([])
  })

  test('a move that would run a line next to or along an unrelated one is not made', () => {
    const edges = [...getSplitEdges(224), getUnrelatedEdge(240)]

    expect(spaceMarks(edges)).toStrictEqual(edges)
  })

  test('branches that slide along their trunk take the line bundled with them at their other port along', () => {
    const bundledSchema = makeSchema({
      tables: ['a', 'b', 'c', 'f'].map((id) => makeTable(id)),
      refs: [
        makeRef({ id: 'r1', from: 'b', to: 'a' }),
        makeRef({ id: 'r2', from: 'c', to: 'a' }),
        makeRef({ id: 'r4', from: 'b', to: 'f' }),
      ],
    })
    const bundledPositions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 600, y: -400 },
      c: { x: 600, y: 400 },
      f: { x: -200, y: -148 },
    })
    const edges = [...getSplitEdges(224), getBundledEdge(224)]

    expect(getMarkConflicts({ schema: bundledSchema, edges })).toStrictEqual([
      { kind: MarkConflictKind.JunctionMarker, at: { x: 215, y: 48 } },
    ])
    expect(
      spaceEdgeMarks({
        schema: bundledSchema,
        positions: bundledPositions,
        edges,
      }),
    ).toStrictEqual([...getSplitEdges(236), getBundledEdge(236)])
  })

  test('the route layout spaces the marks of a real layout only when asked and keeps every hard rule', async () => {
    const sakila = parseDbml({
      name: 'sakila',
      source: await Bun.file('fixtures/public/sakila.dbml').text(),
    })
    const router = createLibavoidRouter(await loadAvoid())
    const [plain, spaced] = [false, true].map((spaceMarks) =>
      getRouteLayout({
        routeEdges: router.routeEdges,
        options: { nudgedFallback: true, spaceMarks },
      })({ schema: sakila, positions: sakilaLayout }),
    )

    expect(
      getMarkConflicts({ schema: sakila, edges: plain ?? [] }),
    ).toStrictEqual([
      { kind: MarkConflictKind.CrossingMarker, at: { x: 1364, y: 532 } },
    ])
    expect(
      getMarkConflicts({ schema: sakila, edges: spaced ?? [] }),
    ).toStrictEqual([])
    expect(
      computeMetrics({
        schema: sakila,
        positions: sakilaLayout,
        edges: spaced ?? [],
      }).hard,
    ).toStrictEqual({
      tableOverlaps: 0,
      edgesThroughTables: 0,
      sharedSegments: 0,
      endpointsOffRow: 0,
    })
  }, 30_000)
})
