import { getBanner, getSourceState } from '#src/features/review/model/banner'
import {
  type HomeItem,
  renderHomePage,
  renderReviewPage,
} from '#src/features/review/model/pages'
import {
  getRegistryEntries,
  type ReviewEntry,
} from '#src/features/review/model/registry'
import { getSourceHash } from '#src/features/review/model/schema-id'
import type { ReviewStore, SchemaSources } from '#src/ports'

import { findEntry, readEntries } from './registry'

interface PageDeps {
  store: ReviewStore
  sources: SchemaSources
}

export async function listSchemas(deps: PageDeps) {
  return getHomeItems(deps, await readEntries(deps))
}

export async function getHomePage(deps: PageDeps) {
  const [read, backups] = await Promise.all([
    deps.store.readRegistry(),
    deps.store.listRegistryBackups(),
  ])
  return renderHomePage({
    items: await getHomeItems(deps, getRegistryEntries(read)),
    registry: {
      invalidReason: read.kind === 'invalid' ? read.reason : undefined,
      backups,
    },
  })
}

export type SchemaPage =
  | { kind: 'page'; html: string }
  | { kind: 'unknown-schema' }

export async function getSchemaPage(
  deps: PageDeps,
  id: string,
): Promise<SchemaPage> {
  const entry = await findEntry(deps, id)
  if (entry === undefined) return { kind: 'unknown-schema' }

  const state = await readSourceState(deps, entry)
  return {
    kind: 'page',
    html: renderReviewPage({
      entry,
      svg: await deps.store.readDiagram(id),
      banner: getBanner({ entry, state }),
    }),
  }
}

function getHomeItems(
  deps: PageDeps,
  entries: ReviewEntry[],
): Promise<HomeItem[]> {
  return Promise.all(
    entries.map(async (entry) => ({
      entry,
      state: await readSourceState(deps, entry),
    })),
  )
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
