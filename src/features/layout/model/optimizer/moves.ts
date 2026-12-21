import { clamp } from 'es-toolkit/math'
import { match } from 'ts-pattern'

import type { Random } from '#src/shared/random/index'

import {
  type BlockLevel,
  cloneState,
  type ColumnsState,
  getAllBlocks,
  getLevels,
  getTableBlocks,
  type TableBlock,
} from './state'

export const moveLimits = {
  maxTableOffsetRows: 8,
  maxBlockOffsetRows: 10,
} as const

enum MoveKind {
  MoveTable = 'move-table',
  SwapTables = 'swap-tables',
  MoveBlock = 'move-block',
  SwapBlocks = 'swap-blocks',
  ShiftTable = 'shift-table',
  ShiftBlock = 'shift-block',
  MirrorBlock = 'mirror-block',
}

const moveWeights = [
  [MoveKind.MoveTable, 4],
  [MoveKind.SwapTables, 3],
  [MoveKind.MoveBlock, 2],
  [MoveKind.SwapBlocks, 2],
  [MoveKind.ShiftTable, 3],
  [MoveKind.ShiftBlock, 2],
  [MoveKind.MirrorBlock, 1],
] as const satisfies readonly (readonly [MoveKind, number])[]

const totalMoveWeight = moveWeights.reduce((sum, [, weight]) => sum + weight, 0)

interface ApplyRandomMoveInput {
  state: ColumnsState
  random: Random
}

export function applyRandomMove({
  state,
  random,
}: ApplyRandomMoveInput): ColumnsState {
  const next = cloneState(state)
  const kind = pickMoveKind(random)
  const blocks = getAllBlocks(next)
  const multiTableBlocks = getTableBlocks(next).filter(
    (block) => block.columns.flat().length > 1,
  )
  const movableLevels = getLevels(next).filter(
    (level) => level.macroColumns.flat().length > 1,
  )

  match(kind)
    .with(MoveKind.MoveTable, () => {
      if (multiTableBlocks.length > 0)
        moveTableWithinBlock({ block: random.pick(multiTableBlocks), random })
    })
    .with(MoveKind.SwapTables, () => {
      if (multiTableBlocks.length > 0)
        swapTablesWithinBlock({
          block: random.pick(multiTableBlocks),
          random,
        })
    })
    .with(MoveKind.MoveBlock, () => {
      if (movableLevels.length > 0)
        moveBlock({ level: random.pick(movableLevels), random })
    })
    .with(MoveKind.SwapBlocks, () => {
      if (movableLevels.length > 0)
        swapBlocks({ level: random.pick(movableLevels), random })
    })
    .with(MoveKind.ShiftTable, () => {
      const tableId = random.pick(
        getTableBlocks(next).flatMap((block) => block.columns.flat()),
      )
      const offset =
        (next.offsetRowsByTable.get(tableId) ?? 0) +
        (random.next() < 0.5 ? -1 : 1)
      next.offsetRowsByTable.set(
        tableId,
        clamp(offset, 0, moveLimits.maxTableOffsetRows),
      )
    })
    .with(MoveKind.ShiftBlock, () => {
      const block = random.pick(blocks)
      block.offsetRows = clamp(
        block.offsetRows + (random.next() < 0.5 ? -1 : 1),
        0,
        moveLimits.maxBlockOffsetRows,
      )
    })
    .with(MoveKind.MirrorBlock, () => {
      const block = random.pick(blocks)
      if (block.kind === 'container') block.macroColumns.reverse()
      else block.columns.reverse()
    })
    .exhaustive()

  return next
}

function pickMoveKind(random: Random) {
  let threshold = random.next() * totalMoveWeight
  for (const [kind, weight] of moveWeights) {
    threshold -= weight
    if (threshold < 0) return kind
  }
  return MoveKind.MoveTable
}

interface BlockMoveInput {
  block: TableBlock
  random: Random
}

function moveTableWithinBlock({ block, random }: BlockMoveInput) {
  const tableCount = block.columns.flat().length
  const columnIndex = random.int(block.columns.length)
  const column = block.columns[columnIndex] ?? []
  if (column.length === 0) return
  const [tableId] = column.splice(random.int(column.length), 1)
  if (tableId === undefined) return

  const maxColumns = Math.ceil(Math.sqrt(tableCount)) + 1
  const canAddColumn = block.columns.length < maxColumns
  const targetIndex = random.int(block.columns.length + (canAddColumn ? 2 : 0))

  if (targetIndex >= block.columns.length) {
    if (targetIndex === block.columns.length) block.columns.unshift([tableId])
    else block.columns.push([tableId])
  } else {
    const target = block.columns[targetIndex] ?? []
    target.splice(random.int(target.length + 1), 0, tableId)
  }

  block.columns = block.columns.filter((candidate) => candidate.length > 0)
}

function swapTablesWithinBlock({ block, random }: BlockMoveInput) {
  const slots = block.columns.flatMap((column, columnIndex) =>
    column.map((_, rowIndex) => [columnIndex, rowIndex] as const),
  )
  const first = random.pick(slots)
  const second = random.pick(slots)
  const firstColumn = block.columns[first[0]]
  const secondColumn = block.columns[second[0]]
  if (firstColumn === undefined || secondColumn === undefined) return
  const firstTable = firstColumn[first[1]]
  const secondTable = secondColumn[second[1]]
  if (firstTable === undefined || secondTable === undefined) return
  firstColumn[first[1]] = secondTable
  secondColumn[second[1]] = firstTable
}

interface LevelMoveInput {
  level: BlockLevel
  random: Random
}

function moveBlock({ level, random }: LevelMoveInput) {
  const sourceIndex = random.int(level.macroColumns.length)
  const source = level.macroColumns[sourceIndex] ?? []
  if (source.length === 0) return
  const [block] = source.splice(random.int(source.length), 1)
  if (block === undefined) return

  const totalBlocks = level.macroColumns.flat().length + 1
  const canAddColumn = level.macroColumns.length < totalBlocks
  const targetIndex = random.int(
    level.macroColumns.length + (canAddColumn ? 1 : 0),
  )

  if (targetIndex >= level.macroColumns.length) {
    level.macroColumns.splice(random.int(level.macroColumns.length + 1), 0, [
      block,
    ])
  } else {
    const target = level.macroColumns[targetIndex] ?? []
    target.splice(random.int(target.length + 1), 0, block)
  }

  level.macroColumns = level.macroColumns.filter(
    (macroColumn) => macroColumn.length > 0,
  )
}

function swapBlocks({ level, random }: LevelMoveInput) {
  const slots = level.macroColumns.flatMap((macroColumn, macroIndex) =>
    macroColumn.map((_, blockIndex) => [macroIndex, blockIndex] as const),
  )
  const first = random.pick(slots)
  const second = random.pick(slots)
  const firstColumn = level.macroColumns[first[0]]
  const secondColumn = level.macroColumns[second[0]]
  if (firstColumn === undefined || secondColumn === undefined) return
  const firstBlock = firstColumn[first[1]]
  const secondBlock = secondColumn[second[1]]
  if (firstBlock === undefined || secondBlock === undefined) return
  firstColumn[first[1]] = secondBlock
  secondColumn[second[1]] = firstBlock
}
