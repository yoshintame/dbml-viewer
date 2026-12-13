import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/geometry/index'
import type { Schema } from '#src/schema/index'

import type { FullCandidate } from './phases'
import {
  evaluateStatesJob,
  runSeedJob,
  type SeedJob,
  type SeedResult,
} from './search'
import type { ColumnsState } from './state'
import type { WorkerRequest } from './worker'

interface WorkerResponse {
  id: number
  result?: unknown
  error?: string
}

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
}

interface PooledWorker {
  worker: Worker
  busy: boolean
}

const pendingById = new Map<number, Pending>()
const pool: PooledWorker[] = []
const queue: WorkerRequest[] = []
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
  return Promise.all(
    jobs.map(
      (job) =>
        enqueue((id) => ({ id, kind: 'seed', job })) as Promise<SeedResult>,
    ),
  )
}

interface EvaluateStatesInput {
  schema: Schema
  previous: Positions | undefined
  states: ColumnsState[]
  avoid: Avoid
  parallel: boolean
}

export async function evaluateStates({
  schema,
  previous,
  states,
  avoid,
  parallel,
}: EvaluateStatesInput): Promise<FullCandidate[]> {
  if (!parallel)
    return evaluateStatesJob({ job: { schema, previous, states }, avoid })
  const batchCount = Math.min(states.length, getPoolSize())
  const batches = Array.from({ length: batchCount }, (_, batchIndex) =>
    states.filter((_, index) => index % batchCount === batchIndex),
  )
  const results = await Promise.all(
    batches.map(
      (batch) =>
        enqueue((id) => ({
          id,
          kind: 'evaluate',
          job: { schema, previous, states: batch },
        })) as Promise<FullCandidate[]>,
    ),
  )
  return states.flatMap((_, index) => {
    const candidate =
      results[index % batchCount]?.[Math.floor(index / batchCount)]
    return candidate === undefined ? [] : [candidate]
  })
}

function enqueue(createRequest: (id: number) => WorkerRequest) {
  const id = nextId
  nextId += 1
  return new Promise<unknown>((resolve, reject) => {
    pendingById.set(id, { resolve, reject })
    queue.push(createRequest(id))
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

function getPoolSize() {
  return Math.max(1, Math.min(8, navigator.hardwareConcurrency - 1))
}

function ensurePool() {
  while (pool.length < getPoolSize()) {
    const worker = new Worker(new URL('./worker.ts', import.meta.url).href)
    const pooled = { worker, busy: false }
    worker.addEventListener(
      'message',
      (event: MessageEvent<WorkerResponse>) => {
        const { id, result, error } = event.data
        pooled.busy = false
        worker.unref()
        const pending = pendingById.get(id)
        pendingById.delete(id)
        if (error === undefined) pending?.resolve(result)
        else pending?.reject(new Error(error))
        dispatch()
      },
    )
    worker.unref()
    pool.push(pooled)
  }
}
