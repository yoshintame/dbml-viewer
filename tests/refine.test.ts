import { describe, expect, test } from 'bun:test'

import { reinsertTable } from '#src/features/layout/model/optimizer/refine'
import {
  type ColumnsState,
  realizeState,
} from '#src/features/layout/model/optimizer/state'
import type { Table } from '#src/features/schema/index'

import { makeTable } from './support'

function makeTallTable(id: string, fieldCount: number): Table {
  return {
    ...makeTable(id),
    fields: Array.from({ length: fieldCount }, (_, index) => ({
      name: `f${index}`,
      type: 'int',
      isPrimaryKey: index === 0,
    })),
  }
}

const tables = [
  makeTable('a'),
  makeTallTable('tall', 24),
  makeTable('c'),
  makeTable('d'),
  makeTable('e'),
  makeTable('f'),
]
const tablesById = new Map(tables.map((table) => [table.id, table]))

function makeState(offsets: [string, number][]): ColumnsState {
  return {
    macroColumns: [
      [
        {
          kind: 'tables',
          id: 'block',
          groupId: undefined,
          clusterId: undefined,
          columns: [
            ['a', 'tall', 'c', 'd'],
            ['e', 'f'],
          ],
          offsetRows: 0,
        },
      ],
    ],
    offsetRowsByTable: new Map(offsets),
  }
}

interface ExpectOthersInPlaceInput {
  state: ColumnsState
  tableId: string
  targetIndex: number
  slot: number
}

function expectOthersInPlace({
  state,
  tableId,
  targetIndex,
  slot,
}: ExpectOthersInPlaceInput) {
  const before = realizeState({ state, tablesById })
  const next = reinsertTable({
    state,
    blockId: 'block',
    tableId,
    targetIndex,
    slot,
    tablesById,
  })
  const after = realizeState({ state: next, tablesById })

  expect(after.get(tableId)).not.toEqual(before.get(tableId))
  for (const table of tables.filter((candidate) => candidate.id !== tableId))
    expect({ id: table.id, position: after.get(table.id) }).toEqual({
      id: table.id,
      position: before.get(table.id),
    })
}

describe('refinement reinsertion', () => {
  test('moving a tall table out of its column keeps every other table at the same pixel position', () => {
    expectOthersInPlace({
      state: makeState([
        ['tall', 3],
        ['c', 2],
      ]),
      tableId: 'tall',
      targetIndex: 1,
      slot: 2,
    })
  })

  test('moving a short table into free rows of another column keeps every other table at the same pixel position', () => {
    expectOthersInPlace({
      state: makeState([
        ['c', 1],
        ['f', 6],
      ]),
      tableId: 'c',
      targetIndex: 1,
      slot: 1,
    })
  })

  test('moving a table further down its own column keeps the tables it passes in place', () => {
    expectOthersInPlace({
      state: makeState([['d', 30]]),
      tableId: 'c',
      targetIndex: 0,
      slot: 3,
    })
  })
})
