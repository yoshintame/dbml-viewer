import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { createWorkerPool } from '#src/adapters/worker-pool/index'
import type { LayoutDeps } from '#src/features/layout/index'

export const testPool = createWorkerPool({
  workerUrl: new URL('../src/worker/main.ts', import.meta.url),
})

export async function loadTestDeps(): Promise<LayoutDeps> {
  return {
    router: createLibavoidRouter(await loadAvoid()),
    startLayouts: createElkStartLayouts(),
    pool: testPool,
  }
}
