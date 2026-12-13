import { match } from 'ts-pattern'

import { loadAvoid } from '#src/routing/index'

import {
  evaluateStatesJob,
  type EvaluateStatesJob,
  runSeedJob,
  type SeedJob,
} from './search'

declare const self: Worker

export type WorkerRequest =
  | { id: number; kind: 'seed'; job: SeedJob }
  | { id: number; kind: 'evaluate'; job: EvaluateStatesJob }

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  loadAvoid()
    .then((avoid) => {
      const result = match(request)
        .with({ kind: 'seed' }, ({ job }) => runSeedJob({ job, avoid }))
        .with({ kind: 'evaluate' }, ({ job }) =>
          evaluateStatesJob({ job, avoid }),
        )
        .exhaustive()
      self.postMessage({ id: request.id, result })
    })
    .catch((error: unknown) => {
      self.postMessage({ id: request.id, error: String(error) })
    })
})
