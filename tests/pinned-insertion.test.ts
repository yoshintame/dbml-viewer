import { describe, expect, test } from 'bun:test'

import {
  getGroupBoxes,
  getRectIntersectionArea,
  getTableRects,
} from '#src/geometry/index'
import {
  getPinnedCandidates,
  insertPinned,
} from '#src/profile/pinned-insertion'
import { loadAvoid } from '#src/routing/index'

import { makeRef, makeSchema, makeTable, positionsOf } from './support'

const schema = makeSchema({
  tables: [
    makeTable('a', 'left'),
    makeTable('b', 'left'),
    makeTable('c', 'right'),
    makeTable('d'),
    makeTable('added', 'left'),
  ],
  refs: [
    makeRef({ id: 'b-a', from: 'b', to: 'a' }),
    makeRef({ id: 'c-a', from: 'c', to: 'a' }),
    makeRef({ id: 'added-a', from: 'added', to: 'a' }),
  ],
  groups: [
    {
      id: 'left',
      name: 'left',
      tableIds: ['a', 'b', 'added'],
      color: undefined,
    },
    { id: 'right', name: 'right', tableIds: ['c'], color: undefined },
  ],
})

const base = positionsOf({
  a: { x: 0, y: 0 },
  b: { x: 0, y: 160 },
  c: { x: 520, y: 0 },
  d: { x: 0, y: 500 },
})

describe('pinned insertion', () => {
  test('offers only spots that overlap no table and enter no foreign group box', () => {
    const { points } = getPinnedCandidates({
      schema,
      positions: base,
      table: makeTable('added', 'left'),
    })

    expect(points.length).toBeGreaterThan(0)
    for (const point of points) {
      const positions = new Map(base).set('added', point)
      const rectsByTable = getTableRects({ schema, positions })
      const added = rectsByTable.get('added')
      if (added === undefined) throw new Error('No rect for the added table')
      for (const [tableId, rect] of rectsByTable)
        if (tableId !== 'added')
          expect(getRectIntersectionArea(added, rect)).toBe(0)
      const boxes = getGroupBoxes({ schema, rectsByTable })
      const left = boxes.find(({ group }) => group.id === 'left')?.box
      const right = boxes.find(({ group }) => group.id === 'right')?.box
      if (left === undefined || right === undefined)
        throw new Error('No group boxes')
      expect(getRectIntersectionArea(added, right)).toBe(0)
      expect(getRectIntersectionArea(left, right)).toBe(0)
      for (const tableId of ['c', 'd']) {
        const rect = rectsByTable.get(tableId)
        if (rect === undefined) throw new Error(`No rect for ${tableId}`)
        expect(getRectIntersectionArea(left, rect)).toBe(0)
      }
    }
  })

  test('keeps every existing table at its exact position, with workers or inline', async () => {
    const avoid = await loadAvoid()
    const run = (parallel: boolean) =>
      insertPinned({
        schema,
        base,
        tableIds: ['added'],
        avoid,
        parallel,
        shortlistSize: undefined,
      })
    const [inline, pooled] = [await run(false), await run(true)]

    for (const [tableId, point] of base)
      expect(inline.positions.get(tableId)).toEqual(point)
    expect(inline.positions.has('added')).toBe(true)
    expect(inline.metrics.hard.tableOverlaps).toBe(0)
    expect(pooled.positions.get('added')).toEqual(inline.positions.get('added'))
    expect(pooled.total).toBe(inline.total)
  })
})
