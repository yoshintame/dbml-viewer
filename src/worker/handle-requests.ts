import { serialize } from 'bun:jsc'

import { match } from 'ts-pattern'

import type {
  WorkerProfile,
  WorkerRequest,
} from '#src/adapters/worker-pool/index'
import {
  evaluatePositionsJob,
  evaluateStatesJob,
  runSeedJob,
} from '#src/features/layout/index'
import type { EdgeRouter } from '#src/ports'
import {
  getProbeSnapshot,
  resetProbe,
  setProbeEnabled,
} from '#src/shared/probe/index'

declare const self: Worker

interface WorkerDeps {
  loadRouter: () => Promise<EdgeRouter>
}

export function handleWorkerRequests({ loadRouter }: WorkerDeps) {
  self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
    const request = event.data
    const receivedAt = performance.now()
    setProbeEnabled(request.profile)
    resetProbe()
    loadRouter()
      .then(({ routeEdges }) => {
        const startedAt = performance.now()
        const result = match(request)
          .with({ kind: 'seed' }, ({ job }) => runSeedJob({ job, routeEdges }))
          .with({ kind: 'evaluate' }, ({ job }) =>
            evaluateStatesJob({ job, routeEdges }),
          )
          .with({ kind: 'evaluate-positions' }, ({ job }) =>
            evaluatePositionsJob({ job, routeEdges }),
          )
          .exhaustive()
        const profile = request.profile
          ? getWorkerProfile({ result, receivedAt, startedAt })
          : undefined
        self.postMessage({ id: request.id, result, profile })
      })
      .catch((error: unknown) => {
        self.postMessage({ id: request.id, error: String(error) })
      })
  })
}

interface GetWorkerProfileInput {
  result: unknown
  receivedAt: number
  startedAt: number
}

function getWorkerProfile({
  result,
  receivedAt,
  startedAt,
}: GetWorkerProfileInput): WorkerProfile {
  const computeMs = performance.now() - startedAt
  const measuredAt = performance.now()
  const resultBytes = serialize(result).byteLength
  return {
    loadMs: startedAt - receivedAt,
    computeMs,
    measureMs: performance.now() - measuredAt,
    resultBytes,
    snapshot: getProbeSnapshot(),
  }
}
