import { loadAvoid } from '#src/routing/index'

import { runSeedJob, type SeedJob } from './search'

declare const self: Worker

export interface SeedJobRequest {
  id: number
  job: SeedJob
}

self.addEventListener('message', (event: MessageEvent<SeedJobRequest>) => {
  const { id, job } = event.data
  loadAvoid()
    .then((avoid) => {
      self.postMessage({ id, result: runSeedJob({ job, avoid }) })
    })
    .catch((error: unknown) => {
      self.postMessage({ id, error: String(error) })
    })
})
