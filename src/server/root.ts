import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { parseArgs } from 'node:util'

import { createElkStartLayouts } from '#src/adapters/elk/index'
import {
  createFsDiagramStore,
  createFsReviewStore,
  createFsSchemaSources,
  createFsServerSecrets,
} from '#src/adapters/fs/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createReviewEventHub } from '#src/adapters/review-events/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'
import {
  getReviewPaths,
  parsePort,
  publishSchemaState,
  type ReviewDeps,
  serverName,
  watchRegisteredSchemas,
} from '#src/features/review/index'
import { packageVersion } from '#src/shared/package/index'
import { createKeyedQueue } from '#src/shared/serial/index'

import { buildClientAssets } from './assets'
import { createRequestHandler } from './routes'
import { createSchemaWatchers } from './watchers'

const workerUrl = new URL('../worker/main.ts', import.meta.url)
const clientEntries = [
  new URL('../features/review/ui/schema-page.ts', import.meta.url),
  new URL('../features/review/ui/review.css', import.meta.url),
]

const watchDebounceMs = 150
const watchRetryDelaysMs = [1000, 2000, 5000, 10_000, 30_000]
const heartbeatMs = 5000

export async function startServer(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: 'string' },
      'state-dir': { type: 'string' },
      'cache-dir': { type: 'string' },
    },
  })
  const defaults = getReviewPaths({ env: process.env, home: homedir() })
  const stateDir = values['state-dir'] ?? defaults.stateDir
  const layoutCacheDir = values['cache-dir'] ?? defaults.layoutCacheDir
  const port =
    values.port === '0'
      ? 0
      : parsePort(values.port ?? process.env['DBML_VIEWER_PORT'])
  if (port === undefined) throw new Error(`Invalid port ${values.port ?? ''}`)
  const secrets = createSecrets()
  const assets = await buildClientAssets(clientEntries)
  const pool = createWorkerPool({ workerUrl })
  const hub = createReviewEventHub()
  const watchers = createSchemaWatchers({
    debounceMs: watchDebounceMs,
    retryDelaysMs: watchRetryDelaysMs,
    onChange: (id) => {
      publishSchemaState(deps, id).catch((error: unknown) => {
        console.error(error)
      })
    },
  })
  const deps: ReviewDeps = {
    layout: {
      router: createLibavoidRouter(await loadAvoid()),
      startLayouts: createElkStartLayouts(),
      pool,
      store: createFsDiagramStore(),
    },
    store: createFsReviewStore({ stateDir }),
    sources: createFsSchemaSources(),
    events: hub,
    watch: { watch: watchers.watchSchema },
    queue: createKeyedQueue(),
    now: () => new Date(),
    log: (message) => {
      console.error(message)
    },
    layoutCacheDir,
  }

  const registry = await deps.store.readRegistry()
  if (registry.kind === 'invalid')
    console.error(
      `The registry in ${stateDir} is unreadable and starts empty: ${registry.reason}`,
    )
  await watchRegisteredSchemas(deps)

  let stopping: Promise<void> | undefined
  const handle = createRequestHandler({
    review: deps,
    subscribe: hub.subscribe,
    shutdown: () => {
      void stop()
    },
    assets,
    secrets,
    health: { name: serverName, version: packageVersion, pid: process.pid },
    getPort: () => server.port ?? port,
    heartbeatMs,
  })
  const { promise: secretsWritten, resolve: markSecretsWritten } =
    Promise.withResolvers<undefined>()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    fetch: async (request, current) => {
      await secretsWritten
      return handle({
        request,
        keepOpen: () => {
          current.timeout(request, 0)
        },
      })
    },
    error: (error) => {
      console.error(error)
      return Response.json({ error: 'Internal error' }, { status: 500 })
    },
  })

  const secretsStore = createFsServerSecrets({
    stateDir,
    port: server.port ?? port,
  })
  const previous = await secretsStore.read()
  if (previous.kind === 'invalid')
    console.error(
      `The server secrets in ${stateDir} were unreadable and are replaced: ${previous.reason}`,
    )
  await secretsStore.write(secrets).catch(async (error: unknown) => {
    await server.stop(true)
    pool.terminate()
    throw error
  })
  markSecretsWritten(undefined)

  function stop() {
    stopping ??= (async () => {
      console.log('dbml-viewer is stopping')
      watchers.close()
      await secretsStore.remove()
      await server.stop(true)
      pool.terminate()
    })().finally(() => {
      process.exit(0)
    })
    return stopping
  }

  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
  console.log(
    `dbml-viewer ${packageVersion} listening on http://localhost:${server.port ?? port} (state in ${stateDir}, pid ${process.pid})`,
  )
}

function createSecrets() {
  return {
    token: randomBytes(32).toString('base64url'),
    secret: randomBytes(32).toString('base64url'),
  }
}
