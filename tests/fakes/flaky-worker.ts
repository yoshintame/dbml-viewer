import { match } from 'ts-pattern'

import type {
  WorkerRequest,
  WorkerResponse,
} from '#src/adapters/worker-pool/index'

declare const self: Worker

let hasCrashed = false

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  const name =
    request.kind === 'evaluate-positions' ? request.job.schema.name : ''
  const answer = (response: Omit<WorkerResponse, 'id'>) => {
    self.postMessage({ id: request.id, ...response } satisfies WorkerResponse)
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
