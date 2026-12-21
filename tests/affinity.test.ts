import { describe, expect, test } from 'bun:test'

import {
  AffinityReason,
  getTableAffinities,
} from '#src/features/layout/model/analysis/index'
import { getCellDistance } from '#src/features/layout/model/metrics/affinity'
import { computeMetrics } from '#src/features/layout/model/metrics/index'

import {
  makeField,
  makeRef,
  makeSchema,
  makeTable,
  positionsOf,
} from './support'

function makeJunctionSchema() {
  return makeSchema({
    tables: [
      makeTable('Playlist'),
      {
        ...makeTable('PlaylistTrack'),
        fields: [
          makeField({ name: 'PlaylistId', isPrimaryKey: true }),
          makeField({ name: 'TrackId', isPrimaryKey: true }),
        ],
      },
      makeTable('Track'),
      makeTable('Album'),
      makeTable('Invoice'),
    ],
    refs: [
      {
        ...makeRef({ id: 'r1', from: 'PlaylistTrack', to: 'Playlist' }),
        source: {
          ...makeRef({ id: 'r1', from: 'PlaylistTrack', to: 'Playlist' })
            .source,
          fieldIndexes: [0],
        },
      },
      makeRef({ id: 'r2', from: 'PlaylistTrack', to: 'Track' }),
      makeRef({ id: 'r3', from: 'Track', to: 'Album' }),
      makeRef({ id: 'r4', from: 'Invoice', to: 'Track' }),
    ],
  })
}

describe('table affinities', () => {
  test('leafs, junction parents and name prefixes are derived from the schema', () => {
    const affinities = getTableAffinities(makeJunctionSchema())

    expect(
      affinities.map(({ a, b, reasons }) => [a, b, reasons.toSorted()]),
    ).toEqual([
      ['Album', 'Track', [AffinityReason.Leaf]],
      ['Invoice', 'Track', [AffinityReason.Leaf]],
      [
        'Playlist',
        'PlaylistTrack',
        [
          AffinityReason.Junction,
          AffinityReason.Leaf,
          AffinityReason.NamePrefix,
        ],
      ],
      ['PlaylistTrack', 'Track', [AffinityReason.Junction]],
    ])
  })

  test('the affinity distance is zero for column or row neighbours and grows with the gap otherwise', () => {
    const schema = makeSchema({
      tables: [makeTable('hub'), makeTable('leaf')],
      refs: [makeRef({ id: 'r1', from: 'leaf', to: 'hub' })],
    })
    const affinityAt = (leaf: { x: number; y: number }) =>
      computeMetrics({
        schema,
        positions: positionsOf({
          hub: { x: 0, y: 0 },
          leaf,
        }),
        edges: [],
      }).soft.affinity

    const below = affinityAt({ x: 0, y: 136 })
    const beside = affinityAt({ x: 300, y: 20 })
    const diagonal = affinityAt({ x: 300, y: 400 })
    const far = affinityAt({ x: 1000, y: 800 })

    expect([below, beside]).toEqual([0, 0])
    expect(diagonal).toBeGreaterThan(2)
    expect(far).toBeGreaterThan(diagonal)
  })

  test('a table between two related tables breaks their adjacency', () => {
    const schema = makeSchema({
      tables: [makeTable('hub'), makeTable('leaf'), makeTable('between')],
      refs: [makeRef({ id: 'r1', from: 'leaf', to: 'hub' })],
    })
    const metrics = computeMetrics({
      schema,
      positions: positionsOf({
        hub: { x: 0, y: 0 },
        between: { x: 0, y: 100 },
        leaf: { x: 0, y: 200 },
      }),
      edges: [],
    })

    expect(metrics.soft.affinity).toBeGreaterThan(0)
  })

  test('row neighbours need half of the shorter table height in common', () => {
    const first = { x: 0, y: 0, width: 200, height: 96 }
    const aligned = { x: 300, y: 40, width: 200, height: 128 }
    const shifted = { x: 300, y: 60, width: 200, height: 128 }

    expect(
      getCellDistance({ first, second: aligned, rects: [first, aligned] }),
    ).toBe(0)
    expect(
      getCellDistance({ first, second: shifted, rects: [first, shifted] }),
    ).toBeGreaterThan(1)
  })
})
