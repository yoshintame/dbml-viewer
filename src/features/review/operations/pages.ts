import { getBanner } from '#src/features/review/model/banner'
import {
  type HomeItem,
  renderHomePage,
  renderReviewPage,
} from '#src/features/review/model/pages'
import {
  getRegistryEntries,
  type ReviewEntry,
} from '#src/features/review/model/registry'
import type { ReviewStore, SchemaSources } from '#src/ports'
import type { KeyedQueue } from '#src/shared/serial/index'

import { readEntries } from './registry'
import { readLockedSnapshot, readSourceState } from './schema-state'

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
  deps: PageDeps & { queue: KeyedQueue },
  id: string,
): Promise<SchemaPage> {
  const snapshot = await readLockedSnapshot(deps, id)
  if (snapshot === undefined) return { kind: 'unknown-schema' }

  const { entry, svg, state } = snapshot
  return {
    kind: 'page',
    html: renderReviewPage({
      entry,
      svg,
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
