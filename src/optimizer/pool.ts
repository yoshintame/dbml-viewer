import type { Avoid } from 'libavoid-js'

import { runSeedJob, type SeedJob, type SeedResult } from './search'
import type { SeedJobRequest } from './worker'

interface SeedJobResponse {
  id: number
  result?: SeedResult
  error?: string
}

interface PooledWorker {
  worker: Worker
  busy: boolean
}

const pendingById = new Map<
  number,
  { resolve: (result: SeedResult) => void; reject: (error: Error) => void }
>()
const pool: PooledWorker[] = []
const queue: SeedJobRequest[] = []
let nextId = 0

interface RunSeedJobsInput {
  jobs: SeedJob[]
  avoid: Avoid
  parallel: boolean
}

export async function runSeedJobs({
  jobs,
  avoid,
  parallel,
}: RunSeedJobsInput): Promise<SeedResult[]> {
  if (!parallel) return jobs.map((job) => runSeedJob({ job, avoid }))
  return Promise.all(jobs.map((job) => enqueue(job)))
}

function enqueue(job: SeedJob) {
  const id = nextId
  nextId += 1
  return new Promise<SeedResult>((resolve, reject) => {
    pendingById.set(id, { resolve, reject })
    queue.push({ id, job })
    dispatch()
  })
}

function dispatch() {
  ensurePool()
  for (const pooled of pool) {
    if (pooled.busy) continue
    const request = queue.shift()
    if (request === undefined) return
    pooled.busy = true
    pooled.worker.ref()
    pooled.worker.postMessage(request)
  }
}

function ensurePool() {
  const size = Math.max(1, Math.min(8, navigator.hardwareConcurrency - 1))
  while (pool.length < size) {
    const worker = new Worker(new URL('./worker.ts', import.meta.url).href)
    const pooled = { worker, busy: false }
    worker.addEventListener(
      'message',
      (event: MessageEvent<SeedJobResponse>) => {
        const { id, result, error } = event.data
        pooled.busy = false
        worker.unref()
        const pending = pendingById.get(id)
        pendingById.delete(id)
        if (result === undefined)
          pending?.reject(new Error(error ?? 'seed job failed'))
        else pending?.resolve(result)
        dispatch()
      },
    )
    worker.unref()
    pool.push(pooled)
  }
}
