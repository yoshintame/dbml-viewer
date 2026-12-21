import { match } from 'ts-pattern'

import type {
  WorkerRequest,
  WorkerResponse,
} from '#src/adapters/worker-pool/index'

declare const self: Worker

let hasCrashed = false

const fakeProfile = {
  loadMs: 0,
  computeMs: 0,
  measureMs: 0,
  resultBytes: 0,
  snapshot: {
    spans: { 'fake.eval': { calls: 1, ms: 1, maxMs: 1 } },
    counters: { 'fake.evaluated': 1 },
  },
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  const name =
    request.kind === 'evaluate-positions' ? request.job.schema.name : ''
  const answer = (response: Omit<WorkerResponse, 'id'>) => {
    self.postMessage({
      id: request.id,
      ...response,
      profile: request.profile ? fakeProfile : undefined,
    } satisfies WorkerResponse)
  }
  const report = { skippedPasses: request.skippedPasses, hasCrashed }

  match(name)
    .with('crash-once', () => {
      if (request.skippedPasses.includes('scene')) answer({ result: [report] })
      else {
        hasCrashed = true
        answer({ result: [report], crashedPasses: ['scene'] })
      }
    })
    .with('throw', () => {
      throw new Error('The fake worker died')
    })
    .with('exit', () => {
      process.exit(1)
    })
    .otherwise(() => {
      answer({ result: [report] })
    })
})
