import { serialize } from 'bun:jsc'

import type {
  FullCandidate,
  PositionsScore,
  SeedResult,
} from '#src/features/layout/index'
import type { EvaluationPool } from '#src/ports'
import {
  countProbe,
  isProbeEnabled,
  mergeProbeSnapshot,
  recordProbe,
} from '#src/shared/probe/index'

import type { WorkerProfile, WorkerRequest, WorkerResponse } from './protocol'

interface Pending {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  kind: WorkerRequest['kind']
  enqueuedAt: number
  postedAt: number
}

interface PooledWorker {
  worker: Worker
  busy: boolean
}

export function createWorkerPool() {
  const pendingById = new Map<number, Pending>()
  const pool: PooledWorker[] = []
  const queue: WorkerRequest[] = []
  let nextId = 0

  function enqueue(createRequest: (id: number) => WorkerRequest) {
    const id = nextId
    nextId += 1
    return new Promise<unknown>((resolve, reject) => {
      const request = createRequest(id)
      const enqueuedAt = performance.now()
      pendingById.set(id, {
        resolve,
        reject,
        kind: request.kind,
        enqueuedAt,
        postedAt: enqueuedAt,
      })
      queue.push(request)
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
      postRequest({
        worker: pooled.worker,
        request,
        pending: pendingById.get(request.id),
      })
    }
  }

  function ensurePool() {
    while (pool.length < getPoolSize()) {
      const worker = new Worker(
        new URL('../../worker/main.ts', import.meta.url).href,
      )
      const pooled = { worker, busy: false }
      worker.addEventListener(
        'message',
        (event: MessageEvent<WorkerResponse>) => {
          const { id, result, error, profile } = event.data
          pooled.busy = false
          worker.unref()
          const pending = pendingById.get(id)
          pendingById.delete(id)
          if (profile !== undefined)
            recordWorkerProfile({
              profile,
              pending,
              receivedAt: performance.now(),
            })
          if (error === undefined) pending?.resolve(result)
          else pending?.reject(new Error(error))
          dispatch()
        },
      )
      worker.unref()
      pool.push(pooled)
    }
  }

  return {
    runSeedJobs: (jobs) =>
      Promise.all(
        jobs.map(
          (job) =>
            enqueue((id) => ({
              id,
              kind: 'seed',
              job,
              profile: isProbeEnabled(),
            })) as Promise<SeedResult>,
        ),
      ),
    evaluateStates: ({ states, ...job }) =>
      runInBatches({
        items: states,
        run: (batch) =>
          enqueue((id) => ({
            id,
            kind: 'evaluate',
            job: { ...job, states: batch },
            profile: isProbeEnabled(),
          })) as Promise<FullCandidate[]>,
      }),
    evaluatePositions: ({ layouts, ...job }) =>
      runInBatches({
        items: layouts,
        run: (batch) =>
          enqueue((id) => ({
            id,
            kind: 'evaluate-positions',
            job: { ...job, layouts: batch },
            profile: isProbeEnabled(),
          })) as Promise<PositionsScore[]>,
      }),
  } satisfies EvaluationPool
}

interface RunInBatchesInput<Item, Result> {
  items: Item[]
  run: (batch: Item[]) => Promise<Result[]>
}

async function runInBatches<Item, Result>({
  items,
  run,
}: RunInBatchesInput<Item, Result>) {
  const batchCount = Math.min(items.length, getPoolSize())
  const batches = Array.from({ length: batchCount }, (_, batchIndex) =>
    items.filter((_, index) => index % batchCount === batchIndex),
  )
  const results = await Promise.all(batches.map((batch) => run(batch)))
  return items.flatMap((_, index) => {
    const result = results[index % batchCount]?.[Math.floor(index / batchCount)]
    return result === undefined ? [] : [result]
  })
}

function getPoolSize() {
  return Math.max(1, Math.min(8, navigator.hardwareConcurrency - 1))
}

interface PostRequestInput {
  worker: Worker
  request: WorkerRequest
  pending: Pending | undefined
}

function postRequest({ worker, request, pending }: PostRequestInput) {
  if (!request.profile) {
    worker.postMessage(request)
    return
  }
  countProbe({
    name: `pool.${request.kind}.request-bytes`,
    value: serialize(request).byteLength,
  })
  const postedAt = performance.now()
  worker.postMessage(request)
  recordProbe({
    name: `pool.${request.kind}.post`,
    ms: performance.now() - postedAt,
  })
  if (pending === undefined) return
  pending.postedAt = postedAt
  recordProbe({
    name: `pool.${pending.kind}.queue-wait`,
    ms: postedAt - pending.enqueuedAt,
  })
}

interface RecordWorkerProfileInput {
  profile: WorkerProfile
  pending: Pending | undefined
  receivedAt: number
}

function recordWorkerProfile({
  profile,
  pending,
  receivedAt,
}: RecordWorkerProfileInput) {
  mergeProbeSnapshot(profile.snapshot)
  if (pending === undefined) return
  const prefix = `pool.${pending.kind}`
  countProbe({ name: `${prefix}.response-bytes`, value: profile.resultBytes })
  recordProbe({ name: `${prefix}.worker-load`, ms: profile.loadMs })
  recordProbe({ name: `${prefix}.worker-compute`, ms: profile.computeMs })
  const roundtripMs = receivedAt - pending.postedAt
  recordProbe({ name: `${prefix}.roundtrip`, ms: roundtripMs })
  recordProbe({
    name: `${prefix}.transfer`,
    ms: roundtripMs - profile.loadMs - profile.computeMs - profile.measureMs,
  })
}
