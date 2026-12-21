import { SourceState } from '#src/features/review/model/banner'
import { ReviewEvent } from '#src/features/review/model/routes'
import type { ReviewEvents, ReviewStore, SchemaSources } from '#src/ports'

import { readSourceState } from './pages'
import { findEntry } from './registry'

interface CheckSchemaDeps {
  store: ReviewStore
  sources: SchemaSources
  events: ReviewEvents
}

export async function checkSchemaChange(deps: CheckSchemaDeps, id: string) {
  const entry = await findEntry(deps, id)
  if (entry === undefined) return undefined
  const state = await readSourceState(deps, entry)
  if (state === SourceState.Changed)
    deps.events.publish({ id, event: ReviewEvent.Changed })
  return state
}
