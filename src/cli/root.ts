import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'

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
import { packageName, packageVersion } from '#src/shared/package/index'

import { runCommand } from './commands'
import { getCliInvocation, getGlobalInstallDirs } from './invocation'

const workerUrl = new URL('../worker/main.ts', import.meta.url)
const serverEntry = new URL('../server/main.ts', import.meta.url)

export function runCli(argv: string[]) {
  const paths = getReviewPaths({ env: process.env, home: homedir() })
  const logPath = getServerLogPath(paths.stateDir)
  return runCommand({
    argv,
    loadDeps: loadLayoutDeps,
    invocation: getCliInvocation({
      entryPath: process.argv[1] ?? '',
      packageScript:
        process.env['npm_package_name'] === packageName
          ? process.env['npm_lifecycle_event']
          : undefined,
      globalInstallDirs: getGlobalInstallDirs({
        env: process.env,
        home: homedir(),
      }),
    }),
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
