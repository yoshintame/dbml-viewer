import {
  getTableHeight,
  tableGeometry,
} from '#src/features/layout/model/geometry/index'
import type { Schema, Table } from '#src/features/schema/index'
import {
  countProbe,
  measure,
  measureAsync,
  recordProbe,
} from '#src/shared/probe/index'

import { optimizerConfig } from './config'
import type { FullCandidate } from './phases'
import {
  type Block,
  cloneState,
  columnSpacing,
  type ColumnsState,
  getLevels,
  getStructureKey,
  getTableBlocks,
} from './state'

type RefineItem =
  | { kind: 'table'; tableId: string }
  | { kind: 'block'; blockId: string }

export type EvaluateStates = (
  states: ColumnsState[],
) => Promise<FullCandidate[]>

export interface RefinePrefilter {
  keep: number
  cheapScore: (state: ColumnsState) => number
}

interface RefineInput {
  schema: Schema
  start: FullCandidate
  evaluateStates: EvaluateStates
  maxPasses?: number | undefined
  prefilter?: RefinePrefilter | undefined
}

export interface RefineResult {
  best: FullCandidate
  routingMs: number[]
  passes: number
}

export async function refine({
  schema,
  start,
  evaluateStates,
  maxPasses = optimizerConfig.maxRefinePasses,
  prefilter,
}: RefineInput): Promise<RefineResult> {
  if (!Number.isInteger(maxPasses) || maxPasses < 0)
    throw new Error(`Invalid refinement pass cap ${maxPasses}`)
  const routingMs: number[] = []
  const items = getRefineItems({ schema, state: start.state })
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  let best = start
  let passes = 0

  while (passes < maxPasses) {
    passes += 1
    const passStartedAt = performance.now()
    let improved = false
    for (const item of items) {
      const seen = new Set([getStructureKey(best.state)])
      const current = best
      const states = measure('refine.slot-states', () =>
        getSlotStates({
          state: current.state,
          item,
          tablesById,
        }).filter((state) => {
          const key = getStructureKey(state)
          if (seen.has(key)) return false
          seen.add(key)
          return true
        }),
      )
      if (states.length === 0) continue
      countProbe({ name: 'refine.batches', value: 1 })
      const shortlist = measure('refine.prefilter', () =>
        prefilterStates({ states, prefilter }),
      )
      const proposals = await measureAsync('refine.evaluate-wall', () =>
        evaluateStates(shortlist),
      )
      routingMs.push(...proposals.map((proposal) => proposal.routingMs))
      const winner = proposals.reduce(
        (leader, proposal) =>
          proposal.total < leader.total ? proposal : leader,
        best,
      )
      if (winner.total < best.total - 1e-6) {
        best = winner
        improved = true
      }
    }
    recordProbe({ name: 'refine.pass', ms: performance.now() - passStartedAt })
    if (!improved) break
  }

  return { best, routingMs, passes }
}

interface PrefilterStatesInput {
  states: ColumnsState[]
  prefilter: RefinePrefilter | undefined
}

function prefilterStates({ states, prefilter }: PrefilterStatesInput) {
  if (prefilter === undefined) return states
  if (states.length <= prefilter.keep) return states
  countProbe({
    name: 'refine.prefiltered-out',
    value: states.length - prefilter.keep,
  })
  return states
    .map((state, index) => ({
      state,
      index,
      score: prefilter.cheapScore(state),
    }))
    .toSorted((a, b) => a.score - b.score || a.index - b.index)
    .slice(0, prefilter.keep)
    .toSorted((a, b) => a.index - b.index)
    .map(({ state }) => state)
}

interface GetRefineItemsInput {
  schema: Schema
  state: ColumnsState
}

function getRefineItems({ schema, state }: GetRefineItemsInput): RefineItem[] {
  const degreeById = new Map(schema.tables.map((table) => [table.id, 0]))
  for (const ref of schema.refs)
    for (const tableId of [ref.source.tableId, ref.target.tableId])
      degreeById.set(tableId, (degreeById.get(tableId) ?? 0) + 1)
  const blockIdBySingleton = new Map(
    getTableBlocks(state).flatMap((block) => {
      const tableIds = block.columns.flat()
      const [only] = tableIds
      return tableIds.length === 1
        ? only === undefined
          ? []
          : [[only, block.id] as const]
        : []
    }),
  )

  const tableItems = schema.tables
    .map((table) => table.id)
    .toSorted((a, b) => (degreeById.get(b) ?? 0) - (degreeById.get(a) ?? 0))
    .map((tableId): RefineItem => {
      const blockId = blockIdBySingleton.get(tableId)
      return blockId === undefined
        ? { kind: 'table', tableId }
        : { kind: 'block', blockId }
    })
  const blockItems = getLevels(state)
    .flatMap((level) => level.macroColumns.flat())
    .filter((block) =>
      block.kind === 'container' ? true : block.columns.flat().length > 1,
    )
    .map((block): RefineItem => ({ kind: 'block', blockId: block.id }))

  return [...tableItems, ...blockItems]
}

interface GetSlotStatesInput {
  state: ColumnsState
  item: RefineItem
  tablesById: Map<string, Table>
}

function getSlotStates({ state, item, tablesById }: GetSlotStatesInput) {
  return item.kind === 'table'
    ? getTableSlotStates({
        state,
        tableId: item.tableId,
        tablesById,
      })
    : getBlockSlotStates({ state, blockId: item.blockId })
}

interface GetTableSlotStatesInput {
  state: ColumnsState
  tableId: string
  tablesById: Map<string, Table>
}

function getTableSlotStates({
  state,
  tableId,
  tablesById,
}: GetTableSlotStatesInput) {
  const block = getTableBlocks(state).find((candidate) =>
    candidate.columns.some((column) => column.includes(tableId)),
  )
  if (block === undefined) return []
  const columnIndex = block.columns.findIndex((column) =>
    column.includes(tableId),
  )
  const rowIndex = block.columns[columnIndex]?.indexOf(tableId) ?? -1

  const reinsertions = [columnIndex - 1, columnIndex, columnIndex + 1].flatMap(
    (targetIndex) => {
      const target = block.columns[targetIndex]
      if (target === undefined) return []
      const slotCount =
        targetIndex === columnIndex ? target.length : target.length + 1
      return Array.from({ length: slotCount }, (_, slot) =>
        reinsertTable({
          state,
          blockId: block.id,
          tableId,
          targetIndex,
          slot,
          tablesById,
        }),
      )
    },
  )
  const swaps = [rowIndex - 1, rowIndex + 1].flatMap((otherRow) => {
    const other = block.columns[columnIndex]?.[otherRow]
    if (other === undefined) return []
    return [
      withTableBlock({
        state,
        blockId: block.id,
        update: (columns) =>
          columns.map((column, index) =>
            index === columnIndex
              ? column.map((id) =>
                  id === tableId ? other : id === other ? tableId : id,
                )
              : column,
          ),
      }),
    ]
  })

  return [...reinsertions, ...swaps]
}

interface WithTableBlockInput {
  state: ColumnsState
  blockId: string
  update: (columns: string[][]) => string[][]
}

function withTableBlock({ state, blockId, update }: WithTableBlockInput) {
  const next = cloneState(state)
  const block = getTableBlocks(next).find(
    (candidate) => candidate.id === blockId,
  )
  if (block !== undefined) block.columns = update(block.columns)
  return next
}

interface ReinsertTableInput {
  state: ColumnsState
  blockId: string
  tableId: string
  targetIndex: number
  slot: number
  tablesById: Map<string, Table>
}

export function reinsertTable({
  state,
  blockId,
  tableId,
  targetIndex,
  slot,
  tablesById,
}: ReinsertTableInput) {
  const table = tablesById.get(tableId)
  const tableRows =
    table === undefined
      ? 0
      : (getTableHeight(table) + columnSpacing.tableGap) /
        tableGeometry.rowHeight
  const next = cloneState(state)
  const block = getTableBlocks(next).find(
    (candidate) => candidate.id === blockId,
  )
  if (block === undefined) return next
  const offsets = next.offsetRowsByTable
  const ownOffset = offsets.get(tableId) ?? 0

  const columns = block.columns.map((column) => {
    const index = column.indexOf(tableId)
    if (index < 0) return [...column]
    const follower = column[index + 1]
    if (follower !== undefined)
      offsets.set(
        follower,
        (offsets.get(follower) ?? 0) + ownOffset + tableRows,
      )
    return column.filter((id) => id !== tableId)
  })
  const target = columns[targetIndex] ?? []
  target.splice(slot, 0, tableId)
  offsets.set(tableId, 0)
  const pushed = target[slot + 1]
  if (pushed !== undefined) {
    const available = offsets.get(pushed) ?? 0
    offsets.set(pushed, available - Math.min(available, tableRows))
  }

  block.columns = columns.filter((column) => column.length > 0)
  return next
}

interface GetBlockSlotStatesInput {
  state: ColumnsState
  blockId: string
}

function getBlockSlotStates({ state, blockId }: GetBlockSlotStatesInput) {
  const level = getLevels(state).find((candidate) =>
    candidate.macroColumns.some((macroColumn) =>
      macroColumn.some((block) => block.id === blockId),
    ),
  )
  if (level === undefined) return []
  const macroIndex = level.macroColumns.findIndex((macroColumn) =>
    macroColumn.some((block) => block.id === blockId),
  )
  const ownLength = level.macroColumns[macroIndex]?.length ?? 0

  const intoColumns = [macroIndex - 1, macroIndex, macroIndex + 1].flatMap(
    (targetIndex) => {
      const target = level.macroColumns[targetIndex]
      if (target === undefined) return []
      const slotCount =
        targetIndex === macroIndex ? target.length : target.length + 1
      return Array.from({ length: slotCount }, (_, slot) =>
        withMovedBlock({
          state,
          blockId,
          place: (macroColumns, block) => {
            macroColumns[targetIndex]?.splice(slot, 0, block)
          },
        }),
      )
    },
  )
  const asNewColumns =
    ownLength > 1
      ? [macroIndex, macroIndex + 1].map((insertAt) =>
          withMovedBlock({
            state,
            blockId,
            place: (macroColumns, block) => {
              macroColumns.splice(insertAt, 0, [block])
            },
          }),
        )
      : []

  return [...intoColumns, ...asNewColumns]
}

interface WithMovedBlockInput {
  state: ColumnsState
  blockId: string
  place: (macroColumns: Block[][], block: Block) => void
}

function withMovedBlock({ state, blockId, place }: WithMovedBlockInput) {
  const next = cloneState(state)
  const level = getLevels(next).find((candidate) =>
    candidate.macroColumns.some((macroColumn) =>
      macroColumn.some((block) => block.id === blockId),
    ),
  )
  if (level === undefined) return next
  const block = level.macroColumns
    .flat()
    .find((candidate) => candidate.id === blockId)
  if (block === undefined) return next
  const macroColumns = level.macroColumns.map((macroColumn) =>
    macroColumn.filter((candidate) => candidate.id !== blockId),
  )
  place(macroColumns, { ...block, offsetRows: 0 })
  level.macroColumns = macroColumns.filter(
    (macroColumn) => macroColumn.length > 0,
  )
  return next
}
