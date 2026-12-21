import type { LayoutFileDeps } from '#src/features/layout/index'
import type {
  ReviewEvents,
  ReviewStore,
  SchemaSources,
  SchemaWatch,
} from '#src/ports'
import type { KeyedQueue } from '#src/shared/serial/index'

export interface ReviewDeps {
  layout: LayoutFileDeps
  store: ReviewStore
  sources: SchemaSources
  events: ReviewEvents
  watch: SchemaWatch
  queue: KeyedQueue
  now: () => Date
  log: (message: string) => void
  layoutCacheDir: string
}
