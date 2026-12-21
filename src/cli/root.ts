import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

import { createElkStartLayouts } from '#src/adapters/elk/index'
import {
  createFsDiagramStore,
  createFsServerSecrets,
} from '#src/adapters/fs/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createReviewServerClient } from '#src/adapters/review-client/index'
import { createServerProcess } from '#src/adapters/server-process/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'
import {
  createInlinePool,
  type LayoutFileDeps,
  optimizerConfig,
} from '#src/features/layout/index'
import {
  getReviewPaths,
  getServerLogPath,
  type ReviewPaths,
  type ServerControlDeps,
} from '#src/features/review/index'
import { packageVersion } from '#src/shared/package/index'

import { type BenchRoots, runCommand } from './commands'

const workerUrl = new URL('../worker/main.ts', import.meta.url)
const serverEntry = new URL('../server/main.ts', import.meta.url)
export const benchOutRoot = fileURLToPath(new URL('../../out', import.meta.url))
const benchFixturesRoot = fileURLToPath(
  new URL('../../fixtures', import.meta.url),
)

export function runCli(argv: string[]) {
  const paths = getReviewPaths({ env: process.env, home: homedir() })
  const logPath = getServerLogPath(paths.stateDir)
  return runCommand({
    argv,
    loadDeps: loadLayoutDeps,
    bench: findBenchRoots(),
    layoutCacheDir: paths.layoutCacheDir,
    cwd: process.cwd(),
    review: {
      envPort: process.env['DBML_VIEWER_PORT'],
      logPath,
      loadControl: (port) => loadServerControl({ port, paths, logPath }),
    },
  }).catch((error: unknown) => {
    console.error(error)
    return 1
  })
}

function findBenchRoots(): BenchRoots | undefined {
  return existsSync(benchFixturesRoot)
    ? { fixturesRoot: benchFixturesRoot, outRoot: benchOutRoot }
    : undefined
}

async function loadLayoutDeps(): Promise<LayoutFileDeps> {
  const router = createLibavoidRouter(await loadAvoid())
  return {
    router,
    startLayouts: createElkStartLayouts(),
    pool: optimizerConfig.parallelSeeds
      ? createWorkerPool({ workerUrl })
      : createInlinePool(router.routeEdges),
    store: createFsDiagramStore(),
  }
}

interface LoadServerControlInput {
  port: number
  paths: ReviewPaths
  logPath: string
}

function loadServerControl({
  port,
  paths,
  logPath,
}: LoadServerControlInput): ServerControlDeps {
  return {
    server: createReviewServerClient({ port }),
    process: createServerProcess({ serverEntry, port, paths, logPath }),
    secrets: createFsServerSecrets({ stateDir: paths.stateDir, port }),
    sleep: (ms) => Bun.sleep(ms),
    createNonce: () => randomBytes(24).toString('base64url'),
    version: packageVersion,
  }
}
