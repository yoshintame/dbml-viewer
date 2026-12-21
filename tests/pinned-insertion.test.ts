import { describe, expect, test } from 'bun:test'

import {
  getGroupBoxes,
  getRectIntersectionArea,
  getTableRects,
} from '#src/features/layout/model/geometry/index'
import {
  evaluatePositionsJob,
  type EvaluatePositionsJob,
} from '#src/features/layout/model/optimizer/index'
import {
  getPinnedCandidates,
  insertPinned,
} from '#src/features/profile/model/pinned-insertion'

import { loadTestDeps, testPool } from './deps'
import { makeRef, makeSchema, makeTable, positionsOf } from './support'

async function getInlineEvaluation() {
  const { router } = await loadTestDeps()
  return (job: EvaluatePositionsJob) =>
    Promise.resolve(
      evaluatePositionsJob({ job, routeEdges: router.routeEdges }),
    )
}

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
    const inlineEvaluation = await getInlineEvaluation()
    const run = (parallel: boolean) =>
      insertPinned({
        schema,
        base,
        tableIds: ['added'],
        evaluatePositions: parallel
          ? testPool.evaluatePositions
          : inlineEvaluation,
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

  test('falls back to spots whose own group box covers other tables when the group is boxed in', async () => {
    const ring = [-400, 0, 360].flatMap((x) =>
      [-240, 0, 200].flatMap((y) =>
        x === 0 && y === 0 ? [] : [{ id: `ring-${x}-${y}`, x, y }],
      ),
    )
    const boxedSchema = makeSchema({
      tables: [
        makeTable('a', 'inner'),
        makeTable('added', 'inner'),
        ...ring.map(({ id }) => makeTable(id)),
      ],
      refs: [makeRef({ id: 'added-a', from: 'added', to: 'a' })],
      groups: [
        {
          id: 'inner',
          name: 'inner',
          tableIds: ['a', 'added'],
          color: undefined,
        },
      ],
    })
    const boxedBase = positionsOf({
      a: { x: 0, y: 0 },
      ...Object.fromEntries(ring.map(({ id, x, y }) => [id, { x, y }])),
    })

    const candidates = getPinnedCandidates({
      schema: boxedSchema,
      positions: boxedBase,
      table: makeTable('added', 'inner'),
    })
    expect(candidates.points.length).toBeGreaterThan(0)
    expect(candidates.relaxedGroupFrame).toBe(true)

    const insertion = await insertPinned({
      schema: boxedSchema,
      base: boxedBase,
      tableIds: ['added'],
      evaluatePositions: await getInlineEvaluation(),
      shortlistSize: 4,
    })
    expect(insertion.relaxedGroupFrame).toBe(true)
    for (const [tableId, point] of boxedBase)
      expect(insertion.positions.get(tableId)).toEqual(point)
    expect(insertion.metrics.hard.tableOverlaps).toBe(0)
  }, 30_000)
})
