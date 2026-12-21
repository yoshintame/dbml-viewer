import { describe, expect, test } from 'bun:test'

import {
  computeMetrics,
  scoreMetrics,
  scoreWeights,
} from '#src/features/layout/model/metrics/index'

import {
  makeField,
  makeRef,
  makeSchema,
  makeTable,
  positionsOf,
} from './support'

const noHardViolations = {
  tableOverlaps: 0,
  edgesThroughTables: 0,
  sharedSegments: 0,
  endpointsOffRow: 0,
}

describe('table geometry used by the metrics', () => {
  test('two-field tables are 200 wide and 96 tall, with rows centred at y+48 and y+80', () => {
    const schema = makeSchema({ tables: [makeTable('a')] })
    const metrics = computeMetrics({
      schema,
      positions: positionsOf({ a: { x: 0, y: 0 } }),
      edges: [],
    })

    expect([
      metrics.soft.width,
      metrics.soft.height,
      metrics.soft.tableArea,
    ]).toEqual([200, 96, 19200])
  })
})

describe('hard metrics', () => {
  test('overlapping tables count once per pair, touching tables do not count', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b'), makeTable('c')],
    })
    const positions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 150, y: 50 },
      c: { x: 350, y: 0 },
    })

    expect(computeMetrics({ schema, positions, edges: [] }).hard).toEqual({
      ...noHardViolations,
      tableOverlaps: 1,
    })
  })

  test('an edge segment through a third table interior counts, a segment along its border does not', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b'), makeTable('obstacle')],
      refs: [makeRef({ id: 'r1', from: 'a', to: 'b' })],
    })
    const positions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 800, y: 0 },
      obstacle: { x: 400, y: 0 },
    })
    const through = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 80 },
          { x: 800, y: 48 },
        ].flatMap((p, i) =>
          i === 0 ? [p, { x: 300, y: 80 }, { x: 300, y: 48 }] : [p],
        ),
      },
    ]
    const along = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 80 },
          { x: 300, y: 80 },
          { x: 300, y: 0 },
          { x: 700, y: 0 },
          { x: 700, y: 48 },
          { x: 800, y: 48 },
        ],
      },
    ]

    expect(computeMetrics({ schema, positions, edges: through }).hard).toEqual({
      ...noHardViolations,
      edgesThroughTables: 1,
    })
    expect(computeMetrics({ schema, positions, edges: along }).hard).toEqual(
      noHardViolations,
    )
  })

  test('collinear overlap between two edges counts as one shared pair, 10px apart or at a common endpoint does not', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b'), makeTable('c'), makeTable('d')],
      refs: [
        makeRef({ id: 'r1', from: 'a', to: 'b' }),
        makeRef({ id: 'r2', from: 'c', to: 'd' }),
      ],
    })
    const positions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 800, y: 0 },
      c: { x: 0, y: 300 },
      d: { x: 800, y: 300 },
    })
    const first = {
      refId: 'r1',
      points: [
        { x: 200, y: 80 },
        { x: 400, y: 80 },
        { x: 400, y: 48 },
        { x: 800, y: 48 },
      ],
    }
    const overlapping = {
      refId: 'r2',
      points: [
        { x: 200, y: 380 },
        { x: 400, y: 380 },
        { x: 400, y: 60 },
        { x: 600, y: 60 },
        { x: 600, y: 348 },
        { x: 800, y: 348 },
      ],
    }
    const shifted = {
      refId: 'r2',
      points: [
        { x: 200, y: 380 },
        { x: 410, y: 380 },
        { x: 410, y: 60 },
        { x: 600, y: 60 },
        { x: 600, y: 348 },
        { x: 800, y: 348 },
      ],
    }

    expect(
      computeMetrics({ schema, positions, edges: [first, overlapping] }).hard,
    ).toEqual({ ...noHardViolations, sharedSegments: 1 })
    expect(
      computeMetrics({ schema, positions, edges: [first, shifted] }).hard,
    ).toEqual(noHardViolations)
  })

  test('edges leaving the same pin may share their first segment', () => {
    const schema = makeSchema({
      tables: [makeTable('hub'), makeTable('b'), makeTable('c')],
      refs: [
        makeRef({ id: 'r1', from: 'b', to: 'hub' }),
        makeRef({ id: 'r2', from: 'c', to: 'hub' }),
      ],
    })
    const positions = positionsOf({
      hub: { x: 0, y: 0 },
      b: { x: 600, y: 0 },
      c: { x: 600, y: 300 },
    })
    const edges = [
      {
        refId: 'r1',
        points: [
          { x: 600, y: 80 },
          { x: 400, y: 80 },
          { x: 400, y: 48 },
          { x: 200, y: 48 },
        ],
      },
      {
        refId: 'r2',
        points: [
          { x: 600, y: 380 },
          { x: 400, y: 380 },
          { x: 400, y: 48 },
          { x: 200, y: 48 },
        ],
      },
    ]

    expect(computeMetrics({ schema, positions, edges }).hard).toEqual(
      noHardViolations,
    )
  })

  test('edges with a common port may overlap anywhere along a shared trunk, edges on other fields of the same table may not', () => {
    const hub = makeTable('hub')
    const schema = makeSchema({
      tables: [
        {
          ...hub,
          fields: [...hub.fields, makeField({ name: 'other' })],
        },
        makeTable('b'),
        makeTable('c'),
      ],
      refs: [
        makeRef({ id: 'r1', from: 'b', to: 'hub' }),
        makeRef({ id: 'r2', from: 'c', to: 'hub' }),
        {
          id: 'r3',
          source: { ...makeRef({ id: 'r3', from: 'c', to: 'hub' }).source },
          target: {
            ...makeRef({ id: 'r3', from: 'c', to: 'hub' }).target,
            fieldIndexes: [2],
          },
        },
      ],
    })
    const positions = positionsOf({
      hub: { x: 0, y: 0 },
      b: { x: 800, y: 0 },
      c: { x: 800, y: 400 },
    })
    const trunk = [
      { x: 200, y: 48 },
      { x: 300, y: 48 },
      { x: 300, y: 300 },
      { x: 500, y: 300 },
    ]
    const r1 = {
      refId: 'r1',
      points: [...trunk, { x: 500, y: 80 }, { x: 800, y: 80 }].toReversed(),
    }
    const r2 = {
      refId: 'r2',
      points: [...trunk, { x: 500, y: 480 }, { x: 800, y: 480 }].toReversed(),
    }
    const r3 = {
      refId: 'r3',
      points: [
        { x: 200, y: 112 },
        { x: 300, y: 112 },
        { x: 300, y: 300 },
        { x: 600, y: 300 },
        { x: 600, y: 480 },
        { x: 800, y: 480 },
      ],
    }

    expect(computeMetrics({ schema, positions, edges: [r1, r2] }).hard).toEqual(
      noHardViolations,
    )
    expect(
      computeMetrics({ schema, positions, edges: [r1, r3] }).hard
        .sharedSegments,
    ).toBe(1)
  })

  test('an endpoint on another row or away from the table side counts, one per edge end', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b')],
      refs: [makeRef({ id: 'r1', from: 'a', to: 'b' })],
    })
    const positions = positionsOf({ a: { x: 0, y: 0 }, b: { x: 600, y: 0 } })
    const onRows = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 80 },
          { x: 400, y: 80 },
          { x: 400, y: 48 },
          { x: 600, y: 48 },
        ],
      },
    ]
    const wrongRow = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 48 },
          { x: 400, y: 48 },
          { x: 400, y: 48 },
          { x: 600, y: 48 },
        ],
      },
    ]
    const offSide = [
      {
        refId: 'r1',
        points: [
          { x: 210, y: 80 },
          { x: 400, y: 80 },
          { x: 400, y: 48 },
          { x: 590, y: 48 },
        ],
      },
    ]

    expect(computeMetrics({ schema, positions, edges: onRows }).hard).toEqual(
      noHardViolations,
    )
    expect(computeMetrics({ schema, positions, edges: wrongRow }).hard).toEqual(
      { ...noHardViolations, endpointsOffRow: 1 },
    )
    expect(computeMetrics({ schema, positions, edges: offSide }).hard).toEqual({
      ...noHardViolations,
      endpointsOffRow: 2,
    })
  })
})

describe('soft metrics', () => {
  test('every perpendicular crossing point counts, touching at a segment end does not', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b'), makeTable('c'), makeTable('d')],
      refs: [
        makeRef({ id: 'r1', from: 'a', to: 'b' }),
        makeRef({ id: 'r2', from: 'c', to: 'd' }),
      ],
    })
    const positions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 800, y: 0 },
      c: { x: 0, y: 300 },
      d: { x: 800, y: 300 },
    })
    const horizontal = {
      refId: 'r1',
      points: [
        { x: 200, y: 80 },
        { x: 500, y: 80 },
        { x: 500, y: 48 },
        { x: 800, y: 48 },
      ],
    }
    const crossing = {
      refId: 'r2',
      points: [
        { x: 200, y: 380 },
        { x: 300, y: 380 },
        { x: 300, y: 20 },
        { x: 700, y: 20 },
        { x: 700, y: 348 },
        { x: 800, y: 348 },
      ],
    }
    const touching = {
      refId: 'r2',
      points: [
        { x: 200, y: 380 },
        { x: 300, y: 380 },
        { x: 300, y: 80 },
        { x: 300, y: 80 },
      ],
    }

    expect(
      computeMetrics({ schema, positions, edges: [horizontal, crossing] }).soft
        .crossings,
    ).toBe(2)
    expect(
      computeMetrics({ schema, positions, edges: [horizontal, touching] }).soft
        .crossings,
    ).toBe(0)
  })

  test('an edge crossing a bundled trunk counts one crossing, not one per bundled edge', () => {
    const schema = makeSchema({
      tables: [
        makeTable('hub'),
        makeTable('b'),
        makeTable('c'),
        makeTable('d'),
      ],
      refs: [
        makeRef({ id: 'r1', from: 'b', to: 'hub' }),
        makeRef({ id: 'r2', from: 'c', to: 'hub' }),
        makeRef({ id: 'r3', from: 'd', to: 'b' }),
      ],
    })
    const positions = positionsOf({
      hub: { x: 0, y: 0 },
      b: { x: 800, y: 0 },
      c: { x: 800, y: 400 },
      d: { x: 400, y: 600 },
    })
    const edges = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 48 },
          { x: 600, y: 48 },
          { x: 600, y: 80 },
          { x: 800, y: 80 },
        ],
      },
      {
        refId: 'r2',
        points: [
          { x: 200, y: 48 },
          { x: 600, y: 48 },
          { x: 600, y: 480 },
          { x: 800, y: 480 },
        ],
      },
      {
        refId: 'r3',
        points: [
          { x: 500, y: 680 },
          { x: 500, y: 20 },
          { x: 700, y: 20 },
          { x: 700, y: 48 },
          { x: 800, y: 48 },
        ],
      },
    ]

    expect(computeMetrics({ schema, positions, edges }).soft.crossings).toBe(1)
  })

  test('bends count interior polyline points and length sums segment lengths', () => {
    const schema = makeSchema({
      tables: [makeTable('a'), makeTable('b')],
      refs: [makeRef({ id: 'r1', from: 'a', to: 'b' })],
    })
    const positions = positionsOf({ a: { x: 0, y: 0 }, b: { x: 600, y: 0 } })
    const edges = [
      {
        refId: 'r1',
        points: [
          { x: 200, y: 80 },
          { x: 400, y: 80 },
          { x: 400, y: 48 },
          { x: 600, y: 48 },
        ],
      },
    ]
    const { soft } = computeMetrics({ schema, positions, edges })

    expect([soft.bends, soft.length]).toEqual([2, 432])
  })

  test('a foreign table inside a group box and two overlapping group boxes are counted', () => {
    const schema = makeSchema({
      tables: [
        makeTable('g1', 'one'),
        makeTable('g2', 'one'),
        makeTable('intruder'),
        makeTable('h1', 'two'),
      ],
      groups: [
        {
          id: 'one',
          name: 'one',
          tableIds: ['g1', 'g2'],
          color: undefined,
          note: undefined,
        },
        {
          id: 'two',
          name: 'two',
          tableIds: ['h1'],
          color: undefined,
          note: undefined,
        },
      ],
    })
    const positions = positionsOf({
      g1: { x: 0, y: 0 },
      g2: { x: 600, y: 0 },
      intruder: { x: 300, y: 0 },
      h1: { x: 830, y: 0 },
    })
    const { soft } = computeMetrics({ schema, positions, edges: [] })

    expect([soft.groupForeignTables, soft.groupOverlaps]).toEqual([1, 1])
  })
})

describe('score', () => {
  test('hard violations are weighted far above soft terms and the breakdown sums to the total', () => {
    const metrics = {
      hard: {
        tableOverlaps: 1,
        edgesThroughTables: 0,
        sharedSegments: 0,
        endpointsOffRow: 0,
      },
      soft: {
        crossings: 2,
        bends: 3,
        length: 560,
        width: 1600,
        height: 1000,
        area: 1_600_000,
        tableArea: 800_000,
        aspectRatio: 1.6,
        groupForeignTables: 0,
        groupOverlaps: 0,
        affinity: 1.5,
      },
    }

    expect(scoreMetrics({ metrics })).toEqual({
      hard: scoreWeights.tableOverlap,
      crossings: 2 * scoreWeights.crossing,
      bends: 3 * scoreWeights.bend,
      length: 2 * scoreWeights.lengthPerTableWidth,
      area: 2 * scoreWeights.areaPerTableArea,
      aspect: 0,
      groups: 0,
      affinity: 1.5 * scoreWeights.affinityPerCell,
      total:
        scoreWeights.tableOverlap +
        2 * scoreWeights.crossing +
        3 * scoreWeights.bend +
        2 * scoreWeights.lengthPerTableWidth +
        2 * scoreWeights.areaPerTableArea +
        1.5 * scoreWeights.affinityPerCell,
    })
  })
})
