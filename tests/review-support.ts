import {
  computeMetrics,
  getLayoutFilePath,
  type LayoutFileDeps,
  resolveSchemaPath,
  type SavedLayoutRead,
  toSavedLayout,
} from '#src/features/layout/index'
import type {
  ReviewDeps,
  ReviewEntry,
  SchemaPageState,
} from '#src/features/review/index'
import { parseDbml } from '#src/features/schema/index'
import type { ReviewStore, SchemaSources } from '#src/ports'
import { createKeyedQueue } from '#src/shared/serial/index'

export function unexpected() {
  return Promise.reject(new Error('not expected'))
}

export function resolveAbsolute(path: string) {
  return resolveSchemaPath({ cwd: '/', path })
}

export async function getEntries(store: ReviewStore) {
  const read = await store.readRegistry()
  return read.kind === 'found' ? read.entries : []
}

export function createMemoryStore(initial: ReviewEntry[] = []): ReviewStore {
  let entries = initial
  const diagrams = new Map<string, string>()
  return {
    readRegistry: () => Promise.resolve({ kind: 'found', entries }),
    writeRegistry: (next) => {
      entries = next
      return Promise.resolve()
    },
    backUpRegistry: unexpected,
    listRegistryBackups: () => Promise.resolve([]),
    readDiagram: (id) => Promise.resolve(diagrams.get(id)),
    writeDiagram: ({ id, svg }) => {
      diagrams.set(id, svg)
      return Promise.resolve()
    },
  }
}

export function createMemorySources(
  sourcesByPath: Record<string, string>,
): SchemaSources {
  return {
    inspect: (path) =>
      Promise.resolve(
        sourcesByPath[path] === undefined
          ? { kind: 'missing' }
          : { kind: 'dbml-file', realPath: path },
      ),
    read: (path) => Promise.resolve(sourcesByPath[path]),
  }
}

interface CreateBlockingSourcesInput {
  sourcesByPath: Record<string, string>
  waiting: (() => void)[]
}

export function createBlockingSources({
  sourcesByPath,
  waiting,
}: CreateBlockingSourcesInput): SchemaSources {
  const memory = createMemorySources(sourcesByPath)
  return {
    inspect: memory.inspect,
    read: async (path) => {
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
      })
      return memory.read(path)
    },
  }
}

export function savedLayoutOf(source: string): SavedLayoutRead {
  const schema = parseDbml({ name: 'a', source })
  return {
    kind: 'found',
    layout: toSavedLayout({
      schema,
      positions: new Map(schema.tables.map(({ id }) => [id, { x: 0, y: 0 }])),
      seed: 1,
    }),
  }
}

export function getLayoutCacheName(path: string) {
  return getLayoutFilePath({
    schemaPath: resolveAbsolute(path),
    cacheDir: '/cache',
  }).slice('/cache/'.length)
}

interface CreateReviewDepsInput {
  sources: SchemaSources
  savedLayout?: SavedLayoutRead
  store?: ReviewStore
}

export function createReviewDeps({
  sources,
  savedLayout = { kind: 'invalid', reason: 'test layout' },
  store = createMemoryStore(),
}: CreateReviewDepsInput) {
  const published: { id: string; state: SchemaPageState }[] = []
  const logged: string[] = []
  const watched: { id: string; path: string }[] = []
  const layout: LayoutFileDeps = {
    router: {
      routeEdges: () => {
        throw new Error('not expected')
      },
    },
    startLayouts: { layered: unexpected, stress: unexpected },
    pool: {
      runSeedJobs: unexpected,
      evaluateStates: unexpected,
      evaluatePositions: (job) =>
        Promise.resolve(
          job.layouts.map((positions) => ({
            total: 0,
            metrics: computeMetrics({
              schema: job.schema,
              positions,
              edges: [],
            }),
            edges: [],
          })),
        ),
    },
    store: {
      readSchemaSource: (path) => {
        throw new Error(`not expected: ${path}`)
      },
      readSavedLayout: () => Promise.resolve(savedLayout),
      writeSavedLayout: unexpected,
      readDiagram: unexpected,
      writeDiagram: unexpected,
      writeSvg: unexpected,
      writePage: unexpected,
    },
  }
  const deps: ReviewDeps & {
    published: typeof published
    logged: typeof logged
    watched: typeof watched
  } = {
    layout,
    store,
    sources,
    events: {
      publish: (event) => {
        published.push(event)
      },
    },
    watch: {
      watch: (request) => {
        watched.push(request)
      },
    },
    queue: createKeyedQueue(),
    now: () => new Date('2026-12-15T10:00:00Z'),
    log: (message) => {
      logged.push(message)
    },
    layoutCacheDir: '/cache',
    published,
    logged,
    watched,
  }
  return deps
}
