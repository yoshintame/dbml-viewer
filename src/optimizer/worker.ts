import { serialize } from 'bun:jsc'

import { match } from 'ts-pattern'

import {
  getProbeSnapshot,
  type ProbeSnapshot,
  resetProbe,
  setProbeEnabled,
} from '#src/probe/index'
import { loadAvoid } from '#src/routing/index'

import {
  evaluatePositionsJob,
  type EvaluatePositionsJob,
  evaluateStatesJob,
  type EvaluateStatesJob,
  runSeedJob,
  type SeedJob,
} from './search'

declare const self: Worker

export type WorkerRequest =
  | { id: number; kind: 'seed'; job: SeedJob; profile: boolean }
  | { id: number; kind: 'evaluate'; job: EvaluateStatesJob; profile: boolean }
  | {
      id: number
      kind: 'evaluate-positions'
      job: EvaluatePositionsJob
      profile: boolean
    }

export interface WorkerProfile {
  loadMs: number
  computeMs: number
  measureMs: number
  resultBytes: number
  snapshot: ProbeSnapshot
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  const receivedAt = performance.now()
  setProbeEnabled(request.profile)
  resetProbe()
  loadAvoid()
    .then((avoid) => {
      const startedAt = performance.now()
      const result = match(request)
        .with({ kind: 'seed' }, ({ job }) => runSeedJob({ job, avoid }))
        .with({ kind: 'evaluate' }, ({ job }) =>
          evaluateStatesJob({ job, avoid }),
        )
        .with({ kind: 'evaluate-positions' }, ({ job }) =>
          evaluatePositionsJob({ job, avoid }),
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
