import { fileURLToPath } from 'node:url'

import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'
import {
  createInlinePool,
  type LayoutDeps,
  optimizerConfig,
} from '#src/features/layout/index'

import { runCommand } from './commands'

export const benchOutRoot = fileURLToPath(new URL('../../out', import.meta.url))

export function runCli(argv: string[]) {
  return runCommand({ argv, loadDeps: loadLayoutDeps, benchOutRoot }).catch(
    (error: unknown) => {
      console.error(error)
      return 1
    },
  )
}

async function loadLayoutDeps(): Promise<LayoutDeps> {
  const router = createLibavoidRouter(await loadAvoid())
  return {
    router,
    startLayouts: createElkStartLayouts(),
    pool: optimizerConfig.parallelSeeds
      ? createWorkerPool()
      : createInlinePool(router.routeEdges),
  }
}
