import { describe, expect, test } from 'bun:test'

import { compactLayout } from '#src/baselines/index'
import { computeMetrics } from '#src/metrics/index'

import { makeSchema, makeTable, positionsOf } from './support'

describe('compaction', () => {
  test('closes gaps down to the minimum spacing, keeps the left-to-right and top-to-bottom order and creates no overlaps', () => {
    const schema = makeSchema({
      tables: ['a', 'b', 'c', 'd'].map((id) => makeTable(id)),
    })
    const positions = positionsOf({
      a: { x: 0, y: 0 },
      b: { x: 1500, y: 20 },
      c: { x: 40, y: 900 },
      d: { x: 1400, y: 1000 },
    })
    const compacted = compactLayout({ schema, positions })

    expect(Object.fromEntries(compacted)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 300, y: 0 },
      c: { x: 0, y: 136 },
      d: { x: 300, y: 136 },
    })
    expect(
      computeMetrics({ schema, positions: compacted, edges: [] }).hard
        .tableOverlaps,
    ).toBe(0)
  })
})
