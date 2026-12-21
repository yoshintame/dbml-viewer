import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createFsDiagramStore } from '#src/adapters/fs/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'
import {
  createInlinePool,
  type LayoutFileDeps,
  optimizerConfig,
} from '#src/features/layout/index'

import { runCommand } from './commands'

const workerUrl = new URL('../worker/main.ts', import.meta.url)
export const benchOutRoot = fileURLToPath(new URL('../../out', import.meta.url))

export function runCli(argv: string[]) {
  return runCommand({
    argv,
    loadDeps: loadLayoutDeps,
    benchOutRoot,
    layoutCacheDir: getLayoutCacheDir(),
    cwd: process.cwd(),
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

function getLayoutCacheDir() {
  return join(
    process.env['XDG_CACHE_HOME'] ?? join(homedir(), '.cache'),
    'dbml-viewer',
  )
}
