import { describe, expect, test } from 'bun:test'

import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { getRouteLayout, type RoutedEdge } from '#src/features/layout/index'
import { computeMetrics } from '#src/features/layout/model/metrics/index'
import {
  getCommonPrefix,
  reorderChannels,
} from '#src/features/layout/model/routing/index'
import { parseDbml, type Schema } from '#src/features/schema/index'

import {
  makeRef,
  makeSchema,
  makeTable,
  positionsOf,
  sakilaLayout,
} from './support'

async function loadSakila() {
  return parseDbml({
    name: 'sakila',
    source: await Bun.file('fixtures/public/sakila.dbml').text(),
  })
}

interface GetRefIdInput {
  schema: Schema
  from: string
  to: string
}

function getRefId({ schema, from, to }: GetRefIdInput) {
  const ref = schema.refs.find(({ source, target }) =>
    source.tableId === from ? target.tableId === to : false,
  )
  if (ref === undefined) throw new Error(`No ref ${from} > ${to}`)
  return ref.id
}

function getRentalRefIds(schema: Schema) {
  return ['inventory', 'customer'].map((to) =>
    getRefId({ schema, from: 'rental', to }),
  )
}

function getInterleavedEdges(refIds: string[], customerSide = 1700) {
  const [inventoryRefId = '', customerRefId = ''] = refIds
  return [
    {
      refId: inventoryRefId,
      points: [
        { x: 1812, y: 500 },
        { x: 1753.3, y: 500 },
        { x: 1753.3, y: 108 },
        { x: 1712, y: 108 },
      ],
    },
    {
      refId: customerRefId,
      points: [
        { x: 1812, y: 532 },
        { x: 1763.3, y: 532 },
        { x: 1763.3, y: 372 },
        { x: customerSide, y: 372 },
      ],
    },
  ]
}

const unrelatedSchema = makeSchema({
  tables: ['a', 'b', 'c', 'd'].map((id) => makeTable(id)),
  refs: [
    makeRef({ id: 'r1', from: 'a', to: 'b' }),
    makeRef({ id: 'r2', from: 'c', to: 'd' }),
  ],
})

const farPositions = positionsOf({
  a: { x: 0, y: 2000 },
  b: { x: 400, y: 2000 },
  c: { x: 800, y: 2000 },
  d: { x: 1200, y: 2000 },
})

function getJogEdges(jogEnd: number) {
  return [
    {
      refId: 'r1',
      points: [
        { x: 0, y: 300 },
        { x: 50, y: 300 },
        { x: 50, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: jogEnd },
        { x: 300, y: jogEnd },
      ],
    },
    {
      refId: 'r2',
      points: [
        { x: -50, y: 0 },
        { x: 30, y: 0 },
        { x: 30, y: 110 },
        { x: 180, y: 110 },
        { x: 180, y: 0 },
        { x: 260, y: 0 },
      ],
    },
  ]
}

const sharedPortSchema = makeSchema({
  tables: ['a', 'b', 'c', 'd', 'e'].map((id) => makeTable(id)),
  refs: [
    makeRef({ id: 'r1', from: 'a', to: 'b' }),
    makeRef({ id: 'r2', from: 'a', to: 'd' }),
    makeRef({ id: 'r3', from: 'c', to: 'e' }),
  ],
})

const zoneScene = {
  first: {
    refId: 'r1',
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 215 },
      { x: 400, y: 215 },
      { x: 400, y: 100 },
      { x: 500, y: 100 },
    ],
  },
  sibling: {
    refId: 'r2',
    points: [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: -50 },
      { x: 395, y: -50 },
      { x: 395, y: 198 },
      { x: 376, y: 198 },
    ],
  },
  unrelated: {
    refId: 'r3',
    points: [
      { x: 150, y: 600 },
      { x: 200, y: 600 },
      { x: 200, y: 205 },
      { x: 370, y: 205 },
      { x: 370, y: 600 },
      { x: 450, y: 600 },
    ],
  },
}

const remergeScene = {
  sibling: {
    refId: 'r1',
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    ],
  },
  branch: {
    refId: 'r2',
    points: [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 90 },
      { x: 200, y: 90 },
      { x: 200, y: 300 },
    ],
  },
  unrelated: {
    refId: 'r3',
    points: [
      { x: -60, y: 30 },
      { x: 20, y: 30 },
      { x: 20, y: 100 },
      { x: 95, y: 100 },
      { x: 95, y: 30 },
      { x: 60, y: 30 },
    ],
  },
}

const farFivePositions = positionsOf({
  a: { x: 0, y: 2000 },
  b: { x: 400, y: 2000 },
  c: { x: 800, y: 2000 },
  d: { x: 1200, y: 2000 },
  e: { x: 1600, y: 2000 },
})

describe('channel reordering', () => {
  test('two verticals of one channel swap when that removes their crossings', async () => {
    const schema = await loadSakila()
    const edges = getInterleavedEdges(getRentalRefIds(schema))
    const reordered = reorderChannels({
      schema,
      positions: sakilaLayout,
      edges,
    })
    const getCrossings = (routed: RoutedEdge[]) =>
      computeMetrics({ schema, positions: sakilaLayout, edges: routed }).soft
        .crossings

    expect(getCrossings(edges)).toBe(2)
    expect(getCrossings(reordered)).toBe(0)
    expect(reordered.map(({ points }) => points[1]?.x)).toEqual([
      1763.3, 1753.3,
    ])
    expect(reordered.map(({ points }) => [points[0], points.at(-1)])).toEqual(
      edges.map(({ points }) => [points[0], points.at(-1)]),
    )
  })

  test('no swap when it would shorten a stub below the minimum', async () => {
    const schema = await loadSakila()
    const positions = new Map(sakilaLayout)
    positions.set('customer', { x: 1423, y: 324 })
    const edges = getInterleavedEdges(getRentalRefIds(schema), 1735)

    expect(reorderChannels({ schema, positions, edges })).toStrictEqual(edges)
  })

  test('no swap when it would leave a neighbouring segment as a short jog', () => {
    const edges = getJogEdges(111)

    expect(
      reorderChannels({
        schema: unrelatedSchema,
        positions: farPositions,
        edges,
      }),
    ).toStrictEqual(edges)
  })

  test('a swap keeps every route orthogonal with all of its corners', () => {
    const edges = getJogEdges(120)
    const reordered = reorderChannels({
      schema: unrelatedSchema,
      positions: farPositions,
      edges,
    })

    expect(reordered.map(({ points }) => points[2]?.y)).toEqual([110, 100])
    expect(reordered.map(({ points }) => points.length)).toEqual([6, 6])
    expect(
      reordered.every(({ points }) =>
        points
          .slice(1)
          .every((point, index) =>
            [point.x === points[index]?.x, point.y === points[index]?.y].some(
              Boolean,
            ),
          ),
      ),
    ).toBe(true)
  })

  test('a swap stays out of the stub zone at the other port of an edge with a common port', () => {
    const { first, sibling, unrelated } = zoneScene
    const swapped = reorderChannels({
      schema: sharedPortSchema,
      positions: farFivePositions,
      edges: [first, unrelated],
    })
    const edges = [first, sibling, unrelated]

    expect(swapped.map(({ points }) => points[2]?.y)).toEqual([205, 215])
    expect(
      reorderChannels({
        schema: sharedPortSchema,
        positions: farFivePositions,
        edges,
      }),
    ).toStrictEqual(edges)
  })

  test('a swap never lets a branch meet its sibling again after the split', () => {
    const { sibling, branch, unrelated } = remergeScene
    const edges = [sibling, branch, unrelated]
    const remerged = [
      sibling,
      {
        ...branch,
        points: branch.points.map(({ x, y }) => ({ x, y: y === 90 ? 100 : y })),
      },
      {
        ...unrelated,
        points: unrelated.points.map(({ x, y }) => ({
          x,
          y: y === 100 ? 90 : y,
        })),
      },
    ]
    const getCrossings = (routed: RoutedEdge[]) =>
      computeMetrics({
        schema: sharedPortSchema,
        positions: farFivePositions,
        edges: routed,
      }).soft.crossings

    expect([getCrossings(edges), getCrossings(remerged)]).toEqual([3, 1])
    expect(
      getCommonPrefix({ first: sibling.points, second: branch.points })?.length,
    ).toBe(50)
    expect(
      reorderChannels({
        schema: sharedPortSchema,
        positions: farFivePositions,
        edges,
      }),
    ).toStrictEqual(edges)
  })

  test('edges with a common port are never swapped', () => {
    const schema = makeSchema({
      tables: ['a', 'b', 'c', 'd'].map((id) => makeTable(id)),
      refs: [
        makeRef({ id: 'r1', from: 'a', to: 'b' }),
        makeRef({ id: 'r2', from: 'a', to: 'c' }),
        makeRef({ id: 'r3', from: 'd', to: 'c' }),
      ],
    })
    const positions = positionsOf({
      a: { x: 0, y: 2000 },
      b: { x: 400, y: 2000 },
      c: { x: 800, y: 2000 },
      d: { x: 1200, y: 2000 },
    })
    const bundled = getInterleavedEdges(['r1', 'r2'])
    const unrelated = getInterleavedEdges(['r1', 'r3'])

    expect(
      reorderChannels({ schema, positions, edges: bundled }),
    ).toStrictEqual(bundled)
    expect(
      reorderChannels({ schema, positions, edges: unrelated }),
    ).not.toStrictEqual(unrelated)
  })

  test('the routed sakila layout untangles the rental edges to inventory and customer', async () => {
    const schema = await loadSakila()
    const route = getRouteLayout({
      routeEdges: createLibavoidRouter(await loadAvoid()).routeEdges,
    })
    const refIds = new Set(getRentalRefIds(schema))
    const rentalEdges = route({ schema, positions: sakilaLayout }).filter(
      ({ refId }) => refIds.has(refId),
    )

    expect(rentalEdges.length).toBe(2)
    expect(
      computeMetrics({ schema, positions: sakilaLayout, edges: rentalEdges })
        .soft.crossings,
    ).toBe(0)
  }, 30_000)
})
