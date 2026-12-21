import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createFsDiagramStore } from '#src/adapters/fs/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createProfileRuns } from '#src/adapters/profile-runs/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'

import { type ProfileCliDeps, runProfileCommand } from './commands'
import { createRouterSpikes } from './spikes/router-spikes'

const workerUrl = new URL('../worker/main.ts', import.meta.url)
const childEntryUrl = new URL('main.ts', import.meta.url)

export function runProfileCli(argv: string[]) {
  return runProfileCommand({
    argv,
    loadDeps: loadProfileDeps,
    openProfileRuns: (outDir) => createProfileRuns({ outDir, childEntryUrl }),
  }).catch((error: unknown) => {
    console.error(error)
    return 1
  })
}

async function loadProfileDeps(): Promise<ProfileCliDeps> {
  const avoid = await loadAvoid()
  return {
    router: createLibavoidRouter(avoid),
    startLayouts: createElkStartLayouts(),
    pool: createWorkerPool({ workerUrl }),
    store: createFsDiagramStore(),
    routerSpikes: createRouterSpikes(avoid),
  }
}
