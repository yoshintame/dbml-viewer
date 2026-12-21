import { pick } from 'es-toolkit'
import { match } from 'ts-pattern'

import {
  getTableHeight,
  getTableWidth,
  type Positions,
  type Rect,
} from '#src/features/layout/model/geometry/index'
import type { Cluster, Schema, Table } from '#src/features/schema/index'

import { getSavedClusters } from './build'
import {
  compareText,
  getFieldsHash,
  getSchemaFingerprint,
  getSchemaRefs,
  isSameRefs,
} from './fingerprint'
import type { SavedLayout, SavedRef, SavedTable } from './format'
import { type ResizeMove, resolveResize, type Size } from './resize'

type FixedStep =
  | { kind: 'rename-group'; from: string; to: string }
  | { kind: 'keep'; tableId: string }
  | { kind: 'rename'; from: string; to: string }
  | { kind: 'remove'; tableId: string }
  | { kind: 'insert'; tableId: string }
  | {
      kind: 'regroup'
      tableId: string
      from: string | undefined
      to: string | undefined
    }
  | { kind: 'reroute' }

interface PlannedResize {
  kind: 'resize'
  tableId: string
  from: Size
  to: Size
}

interface ResolvedResize extends PlannedResize {
  move: ResizeMove
}

type PlannedStep = FixedStep | PlannedResize

export type LayoutStep = FixedStep | ResolvedResize

export type LayoutUpdate =
  | { kind: 'unchanged' }
  | { kind: 'patch'; steps: LayoutStep[] }
  | {
      kind: 'relayout'
      steps: LayoutStep[]
      changedTables: number
      tables: number
    }

const patchConfig = {
  maxChangedShare: 1 / 3,
}

interface PlanLayoutUpdateInput {
  schema: Schema
  saved: SavedLayout
}

export function planLayoutUpdate({
  schema,
  saved,
}: PlanLayoutUpdateInput): LayoutUpdate {
  if (saved.fingerprint === getSchemaFingerprint(schema))
    return { kind: 'unchanged' }

  const steps = getLayoutSteps({ schema, saved })
  const changedTables = countChangedTables(steps)
  const tables = Math.max(schema.tables.length, saved.tables.size)
  return changedTables > tables * patchConfig.maxChangedShare
    ? { kind: 'relayout', steps, changedTables, tables }
    : { kind: 'patch', steps }
}

export function getLayoutSteps({
  schema,
  saved,
}: PlanLayoutUpdateInput): LayoutStep[] {
  const currentIds = new Set(schema.tables.map((table) => table.id))
  const removedIds = [...saved.tables.keys()]
    .filter((tableId) => !currentIds.has(tableId))
    .toSorted(compareText)
  const addedTables = schema.tables.filter(
    (table) => !saved.tables.has(table.id),
  )
  const renamedFrom = matchRenames({ schema, saved, removedIds, addedTables })
  const renamedIds = new Set(renamedFrom.values())
  const renamedGroups = matchGroupRenames({ schema, saved, renamedFrom })

  const groupSteps = [...renamedGroups].map(([from, to]): PlannedStep => ({
    kind: 'rename-group',
    from,
    to,
  }))
  const tableSteps = schema.tables.flatMap((table) =>
    getTableSteps({
      table,
      renamedGroups,
      saved: findSavedTable({
        saved,
        savedId: renamedFrom.get(table.id) ?? table.id,
      }),
    }),
  )
  const removeSteps = removedIds
    .filter((tableId) => !renamedIds.has(tableId))
    .map((tableId): PlannedStep => ({ kind: 'remove', tableId }))
  const rerouteSteps: PlannedStep[] = isSameRefs(
    renameRefs({ refs: saved.refs, renamedFrom }),
    getSchemaRefs(schema),
  )
    ? []
    : [{ kind: 'reroute' }]

  return applyLayoutSteps({
    schema,
    saved,
    steps: [...groupSteps, ...tableSteps, ...removeSteps, ...rerouteSteps],
  }).steps
}

const stepPhases = {
  'rename-group': 0,
  keep: 0,
  rename: 0,
  remove: 0,
  insert: 0,
  regroup: 0,
  resize: 1,
  reroute: 2,
} satisfies Record<LayoutStep['kind'], number>

const isTableChange = {
  'rename-group': false,
  keep: false,
  rename: false,
  remove: true,
  insert: true,
  regroup: true,
  resize: true,
  reroute: false,
} satisfies Record<LayoutStep['kind'], boolean>

interface SavedTableEntry {
  id: string
  table: SavedTable
}

interface FindSavedTableInput {
  saved: SavedLayout
  savedId: string
}

function findSavedTable({
  saved,
  savedId,
}: FindSavedTableInput): SavedTableEntry | undefined {
  const table = saved.tables.get(savedId)
  return table === undefined ? undefined : { id: savedId, table }
}

interface GetTableStepsInput {
  table: Table
  renamedGroups: Map<string, string>
  saved: SavedTableEntry | undefined
}

function getTableSteps({
  table,
  renamedGroups,
  saved,
}: GetTableStepsInput): PlannedStep[] {
  if (saved === undefined) return [{ kind: 'insert', tableId: table.id }]

  const renameSteps: PlannedStep[] =
    saved.id === table.id
      ? []
      : [{ kind: 'rename', from: saved.id, to: table.id }]
  const size = { width: getTableWidth(table), height: getTableHeight(table) }
  const savedSize = { width: saved.table.width, height: saved.table.height }
  const savedGroup =
    saved.table.group === undefined
      ? undefined
      : (renamedGroups.get(saved.table.group) ?? saved.table.group)
  const changeSteps: PlannedStep[] =
    savedGroup === table.groupId
      ? isSameSize(size, savedSize)
        ? []
        : [
            {
              kind: 'resize',
              tableId: table.id,
              from: savedSize,
              to: size,
            },
          ]
      : [
          {
            kind: 'regroup',
            tableId: table.id,
            from: saved.table.group,
            to: table.groupId,
          },
        ]
  const steps = [...renameSteps, ...changeSteps]
  return steps.length === 0 ? [{ kind: 'keep', tableId: table.id }] : steps
}

interface MatchGroupRenamesInput {
  schema: Schema
  saved: SavedLayout
  renamedFrom: Map<string, string>
}

function matchGroupRenames({
  schema,
  saved,
  renamedFrom,
}: MatchGroupRenamesInput): Map<string, string> {
  const renamedTo = invertRenames(renamedFrom)
  const savedMembers = getGroupMembers(
    [...saved.tables].map(([tableId, { group }]) => ({
      tableId: renamedTo.get(tableId) ?? tableId,
      group,
    })),
  )
  const currentMembers = getGroupMembers(
    schema.tables.map((table) => ({ tableId: table.id, group: table.groupId })),
  )
  const removedByMembers = Map.groupBy(
    [...savedMembers].filter(([group]) => !currentMembers.has(group)),
    ([, members]) => members,
  )
  const addedByMembers = Map.groupBy(
    [...currentMembers].filter(([group]) => !savedMembers.has(group)),
    ([, members]) => members,
  )
  return new Map(
    [...removedByMembers].flatMap(([members, removed]) => {
      const from = getOnly(removed)
      const to = getOnly(addedByMembers.get(members) ?? [])
      return from === undefined
        ? []
        : to === undefined
          ? []
          : [[from[0], to[0]] as const]
    }),
  )
}

interface GroupMember {
  tableId: string
  group: string | undefined
}

function getGroupMembers(members: GroupMember[]) {
  const membersByGroup = Map.groupBy(
    members.flatMap(({ tableId, group }) =>
      group === undefined ? [] : [{ tableId, group }],
    ),
    ({ group }) => group,
  )
  return new Map(
    [...membersByGroup]
      .toSorted(([a], [b]) => compareText(a, b))
      .map(([group, groupMembers]) => [
        group,
        JSON.stringify(
          groupMembers.map(({ tableId }) => tableId).toSorted(compareText),
        ),
      ]),
  )
}

interface MatchRenamesInput {
  schema: Schema
  saved: SavedLayout
  removedIds: string[]
  addedTables: Table[]
}

function matchRenames({
  schema,
  saved,
  removedIds,
  addedTables,
}: MatchRenamesInput) {
  const currentRefs = getSchemaRefs(schema)
  const removed = removedIds.map((tableId): RenameCandidate => ({
    id: tableId,
    fieldsHash: saved.tables.get(tableId)?.fieldsHash ?? '',
    refs: getOwnRefs({ tableId, refs: saved.refs }),
  }))
  const added = addedTables.map((table): RenameCandidate => ({
    id: table.id,
    fieldsHash: getFieldsHash(table),
    refs: getOwnRefs({ tableId: table.id, refs: currentRefs }),
  }))
  const matched = matchUntilStable({ removed, added, renamedFrom: new Map() })
  return dropInconsistentRenames({ removed, added, renamedFrom: matched })
}

interface RenameCandidate {
  id: string
  fieldsHash: string
  refs: SavedRef[]
}

type RefEndToken =
  | ['self']
  | ['pending']
  | ['gone', string]
  | ['new', string]
  | ['table', string]

interface RenameMatchInput {
  removed: RenameCandidate[]
  added: RenameCandidate[]
  renamedFrom: Map<string, string>
}

function matchUntilStable({
  removed,
  added,
  renamedFrom,
}: RenameMatchInput): Map<string, string> {
  const renamedTo = invertRenames(renamedFrom)
  const pendingRemoved = removed.filter(({ id }) => !renamedTo.has(id))
  const pendingAdded = added.filter(({ id }) => !renamedFrom.has(id))
  const pendingRemovedIds = new Set(pendingRemoved.map(({ id }) => id))
  const pendingAddedIds = new Set(pendingAdded.map(({ id }) => id))
  const removedBySignature = Map.groupBy(pendingRemoved, (candidate) =>
    getRenameSignature({
      candidate,
      getForeignEnd: (table) => {
        const to = renamedTo.get(table)
        if (to !== undefined) return ['table', to]
        return pendingRemovedIds.has(table) ? ['pending'] : ['table', table]
      },
    }),
  )
  const addedBySignature = Map.groupBy(pendingAdded, (candidate) =>
    getRenameSignature({
      candidate,
      getForeignEnd: (table) =>
        pendingAddedIds.has(table) ? ['pending'] : ['table', table],
    }),
  )
  const pairs = [...removedBySignature].flatMap(([signature, candidates]) => {
    const from = getOnly(candidates)
    const to = getOnly(addedBySignature.get(signature) ?? [])
    return from === undefined
      ? []
      : to === undefined
        ? []
        : [[to.id, from.id] as const]
  })
  if (pairs.length === 0) return renamedFrom

  return matchUntilStable({
    removed,
    added,
    renamedFrom: new Map([...renamedFrom, ...pairs]),
  })
}

function dropInconsistentRenames({
  removed,
  added,
  renamedFrom,
}: RenameMatchInput): Map<string, string> {
  const renamedTo = invertRenames(renamedFrom)
  const removedById = new Map(
    removed.map((candidate) => [candidate.id, candidate]),
  )
  const addedById = new Map(added.map((candidate) => [candidate.id, candidate]))
  const goneIds = new Set(
    removed.map(({ id }) => id).filter((tableId) => !renamedTo.has(tableId)),
  )
  const newIds = new Set(
    added.map(({ id }) => id).filter((tableId) => !renamedFrom.has(tableId)),
  )
  const consistent = new Map(
    [...renamedFrom].filter(([to, from]) => {
      const before = removedById.get(from)
      const after = addedById.get(to)
      if (before === undefined || after === undefined) return false
      const savedSignature = getRenameSignature({
        candidate: before,
        getForeignEnd: (table) => {
          const renamed = renamedTo.get(table)
          if (renamed !== undefined) return ['table', renamed]
          return goneIds.has(table) ? ['gone', table] : ['table', table]
        },
      })
      const currentSignature = getRenameSignature({
        candidate: after,
        getForeignEnd: (table) =>
          newIds.has(table) ? ['new', table] : ['table', table],
      })
      return savedSignature === currentSignature
    }),
  )
  return consistent.size === renamedFrom.size
    ? consistent
    : dropInconsistentRenames({ removed, added, renamedFrom: consistent })
}

interface GetRenameSignatureInput {
  candidate: RenameCandidate
  getForeignEnd: (table: string) => RefEndToken
}

function getRenameSignature({
  candidate,
  getForeignEnd,
}: GetRenameSignatureInput) {
  const getEnd = ({ table, fields }: SavedRef['source']) => [
    table === candidate.id ? ['self'] : getForeignEnd(table),
    fields,
  ]
  return JSON.stringify([
    candidate.fieldsHash,
    candidate.refs
      .map(({ source, target }) =>
        JSON.stringify([...getEnd(source), ...getEnd(target)]),
      )
      .toSorted(compareText),
  ])
}

function invertRenames(renamedFrom: Map<string, string>) {
  return new Map([...renamedFrom].map(([to, from]) => [from, to] as const))
}

function getOnly<Item>(items: Item[]) {
  return items.length === 1 ? items[0] : undefined
}

interface GetOwnRefsInput {
  tableId: string
  refs: SavedRef[]
}

function getOwnRefs({ tableId, refs }: GetOwnRefsInput) {
  return refs.filter(({ source, target }) =>
    [source.table, target.table].includes(tableId),
  )
}

interface RenameRefsInput {
  refs: SavedRef[]
  renamedFrom: Map<string, string>
}

function renameRefs({ refs, renamedFrom }: RenameRefsInput): SavedRef[] {
  const renamedTo = invertRenames(renamedFrom)
  const getEnd = ({ table, fields }: SavedRef['source']) => ({
    table: renamedTo.get(table) ?? table,
    fields,
  })
  return refs.map(({ source, target }) => ({
    source: getEnd(source),
    target: getEnd(target),
  }))
}

interface PatchBase {
  positions: Positions
  clusters: Cluster[]
  insertIds: string[]
}

interface GetPatchBaseInput {
  schema: Schema
  saved: SavedLayout
  steps: PlannedStep[]
}

export function getPatchBase({
  schema,
  saved,
  steps,
}: GetPatchBaseInput): PatchBase {
  const { rectsByTable, clusters, insertIds } = applyLayoutSteps({
    schema,
    saved,
    steps,
  })

  return {
    positions: new Map(
      schema.tables.flatMap((table) => {
        const rect = rectsByTable.get(table.id)
        return rect === undefined ? [] : [[table.id, pick(rect, ['x', 'y'])]]
      }),
    ),
    clusters,
    insertIds: schema.tables
      .map((table) => table.id)
      .filter((tableId) => insertIds.has(tableId)),
  }
}

interface PatchState {
  rectsByTable: Map<string, Rect>
  clusters: Cluster[]
  insertIds: Set<string>
  steps: LayoutStep[]
}

function applyLayoutSteps({ schema, saved, steps }: GetPatchBaseInput) {
  const initial: PatchState = {
    rectsByTable: new Map(
      [...saved.tables].map(([tableId, table]) => [
        tableId,
        pick(table, ['x', 'y', 'width', 'height']),
      ]),
    ),
    clusters: getSavedClusters(saved).filter(
      (cluster) => cluster.tableIds.length > 1,
    ),
    insertIds: new Set(),
    steps: [],
  }
  return steps
    .toSorted((a, b) => stepPhases[a.kind] - stepPhases[b.kind])
    .reduce((state, step) => applyLayoutStep({ schema, state, step }), initial)
}

interface ApplyLayoutStepInput {
  schema: Schema
  state: PatchState
  step: PlannedStep
}

function applyLayoutStep({
  schema,
  state,
  step,
}: ApplyLayoutStepInput): PatchState {
  return match(step)
    .with({ kind: 'rename-group' }, (renameGroup) =>
      withStep({
        state: {
          ...state,
          clusters: state.clusters.map((cluster) =>
            cluster.groupId === renameGroup.from
              ? { ...cluster, groupId: renameGroup.to }
              : cluster,
          ),
        },
        step: renameGroup,
      }),
    )
    .with({ kind: 'keep' }, { kind: 'reroute' }, (fixed) =>
      withStep({ state, step: fixed }),
    )
    .with({ kind: 'rename' }, (rename) => {
      const rectsByTable = new Map(state.rectsByTable)
      const rect = rectsByTable.get(rename.from)
      rectsByTable.delete(rename.from)
      if (rect !== undefined) rectsByTable.set(rename.to, rect)
      return withStep({
        state: {
          ...state,
          rectsByTable,
          clusters: state.clusters.map((cluster) => ({
            ...cluster,
            tableIds: cluster.tableIds.map((tableId) =>
              tableId === rename.from ? rename.to : tableId,
            ),
          })),
        },
        step: rename,
      })
    })
    .with({ kind: 'remove' }, (remove) =>
      withStep({
        state: unplaceTable({ state, tableId: remove.tableId }),
        step: remove,
      }),
    )
    .with({ kind: 'insert' }, (insert) =>
      withStep({
        state: {
          ...state,
          insertIds: new Set(state.insertIds).add(insert.tableId),
        },
        step: insert,
      }),
    )
    .with({ kind: 'regroup' }, (regroup) => {
      const unplaced = unplaceTable({ state, tableId: regroup.tableId })
      return withStep({
        state: {
          ...unplaced,
          insertIds: new Set(unplaced.insertIds).add(regroup.tableId),
        },
        step: regroup,
      })
    })
    .with({ kind: 'resize' }, ({ tableId, from, to }) => {
      const { move, rectsByTable } = resolveResize({
        schema: { ...schema, clusters: state.clusters },
        rectsByTable: state.rectsByTable,
        tableId,
        size: to,
      })
      return withStep({
        state: {
          ...state,
          rectsByTable,
          insertIds:
            move.kind === 'replace'
              ? new Set(state.insertIds).add(tableId)
              : state.insertIds,
        },
        step: { kind: 'resize', tableId, from, to, move },
      })
    })
    .exhaustive()
}

interface WithStepInput {
  state: PatchState
  step: LayoutStep
}

function withStep({ state, step }: WithStepInput): PatchState {
  return { ...state, steps: [...state.steps, step] }
}

interface UnplaceTableInput {
  state: PatchState
  tableId: string
}

function unplaceTable({ state, tableId }: UnplaceTableInput): PatchState {
  const rectsByTable = new Map(state.rectsByTable)
  rectsByTable.delete(tableId)
  return {
    ...state,
    rectsByTable,
    clusters: state.clusters
      .map((cluster) => ({
        ...cluster,
        tableIds: cluster.tableIds.filter((memberId) => memberId !== tableId),
      }))
      .filter((cluster) => cluster.tableIds.length > 1),
  }
}

export function countLayoutSteps(steps: LayoutStep[]) {
  const counts = {
    'rename-group': 0,
    keep: 0,
    rename: 0,
    remove: 0,
    insert: 0,
    regroup: 0,
    resize: 0,
    reroute: 0,
  } satisfies Record<LayoutStep['kind'], number>
  for (const step of steps) counts[step.kind] += 1
  return counts
}

export function isNoopPlan(steps: LayoutStep[]) {
  return steps.every((step) => step.kind === 'keep')
}

function countChangedTables(steps: LayoutStep[]) {
  return steps.filter((step) => isTableChange[step.kind]).length
}

function isSameSize(a: Size, b: Size) {
  return a.width === b.width ? a.height === b.height : false
}
