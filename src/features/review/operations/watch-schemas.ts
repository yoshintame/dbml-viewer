import {
  getWatchedPath,
  type ReviewEntry,
} from '#src/features/review/model/registry'
import type { ReviewStore, SchemaWatch } from '#src/ports'

import { findEntry, readEntries } from './registry'

interface WatchDeps {
  store: ReviewStore
  watch: SchemaWatch
}

export async function watchRegisteredSchemas(deps: WatchDeps) {
  const entries = await readEntries(deps)
  for (const entry of entries) watchEntry(deps, entry)
  return entries.length
}

export type SchemaEvents = { kind: 'watched' } | { kind: 'unknown-schema' }

export async function watchSchemaEvents(
  deps: WatchDeps,
  id: string,
): Promise<SchemaEvents> {
  const entry = await findEntry(deps, id)
  if (entry === undefined) return { kind: 'unknown-schema' }
  watchEntry(deps, entry)
  return { kind: 'watched' }
}

function watchEntry({ watch }: { watch: SchemaWatch }, entry: ReviewEntry) {
  watch.watch({ id: entry.id, path: getWatchedPath(entry) })
}
