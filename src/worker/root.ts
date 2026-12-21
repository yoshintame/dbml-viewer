import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'

import { handleWorkerRequests } from './handle-requests'

export function startWorker() {
  handleWorkerRequests({
    loadRouter: async (skippedPasses) =>
      createLibavoidRouter(await loadAvoid(), { skippedPasses }),
  })
}
