import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createFsDiagramStore } from '#src/adapters/fs/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'

import { type ProfileCliDeps, runProfileCommand } from './commands'
import { createRouterSpikes } from './spikes/router-spikes'

export function runProfileCli(argv: string[]) {
  return runProfileCommand({ argv, loadDeps: loadProfileDeps }).catch(
    (error: unknown) => {
      console.error(error)
      return 1
    },
  )
}

async function loadProfileDeps(): Promise<ProfileCliDeps> {
  const avoid = await loadAvoid()
  return {
    router: createLibavoidRouter(avoid),
    startLayouts: createElkStartLayouts(),
    pool: createWorkerPool(),
    store: createFsDiagramStore(),
    routerSpikes: createRouterSpikes(avoid),
  }
}
