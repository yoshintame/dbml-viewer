import { getSourceState } from '#src/features/review/model/banner'
import {
  getPageState,
  type SchemaPageState,
  type SchemaSnapshot,
} from '#src/features/review/model/page-state'
import type { ReviewEntry } from '#src/features/review/model/registry'
import { getSourceHash } from '#src/features/review/model/schema-id'
import type { ReviewEvents, ReviewStore, SchemaSources } from '#src/ports'
import type { KeyedQueue } from '#src/shared/serial/index'

import { findEntry } from './registry'

interface SnapshotDeps {
  store: ReviewStore
  sources: SchemaSources
}

interface LockedSnapshotDeps extends SnapshotDeps {
  queue: KeyedQueue
}

export function runForSchema<Result>(
  { queue }: { queue: KeyedQueue },
  id: string,
  task: () => Promise<Result>,
) {
  return queue.run(`schema:${id}`, task)
}

async function readSnapshot(
  deps: SnapshotDeps,
  id: string,
): Promise<SchemaSnapshot | undefined> {
  const entry = await findEntry(deps, id)
  if (entry === undefined) return undefined
  const [svg, state] = await Promise.all([
    deps.store.readDiagram(id),
    readSourceState(deps, entry),
  ])
  return { entry, svg, state }
}

export function readLockedSnapshot(deps: LockedSnapshotDeps, id: string) {
  return runForSchema(deps, id, () => readSnapshot(deps, id))
}

interface SendSchemaStateInput {
  id: string
  send: (state: SchemaPageState) => void
  isWanted?: () => boolean
}

export function sendSchemaState(
  deps: LockedSnapshotDeps,
  { id, send, isWanted = () => true }: SendSchemaStateInput,
) {
  return runForSchema(deps, id, async () => {
    if (!isWanted()) return
    const snapshot = await readSnapshot(deps, id)
    if (snapshot !== undefined && isWanted()) send(getPageState(snapshot))
  })
}

export function publishSchemaState(
  deps: LockedSnapshotDeps & { events: ReviewEvents },
  id: string,
) {
  return sendSchemaState(deps, {
    id,
    send: (state) => {
      deps.events.publish({ id, state })
    },
  })
}

export async function readSourceState(
  { sources }: { sources: SchemaSources },
  entry: ReviewEntry,
) {
  const source = await sources.read(entry.path)
  return getSourceState({
    entry,
    sourceHash: source === undefined ? undefined : getSourceHash(source),
  })
}
