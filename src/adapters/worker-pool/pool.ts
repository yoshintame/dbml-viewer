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
  request: WorkerRequest
  attempts: number
  enqueuedAt: number
  postedAt: number
}

interface PooledWorker {
  worker: Worker
  requestId: number | undefined
  isRetired: boolean
}

const maxAttempts = 4

interface ReceiveInput {
  pooled: PooledWorker
  response: WorkerResponse
}

interface SettleInput {
  pending: Pending
  response: WorkerResponse
}

interface FailWorkerInput {
  pooled: PooledWorker
  reason: string
}

interface SettleFailedInput {
  pending: Pending
  reason: string
}

interface RetryInput {
  pending: Pending
  skippedPasses: string[]
}

interface CreateWorkerPoolInput {
  workerUrl: URL
  size?: number | undefined
}

export function createWorkerPool({
  workerUrl,
  size = getDefaultPoolSize(),
}: CreateWorkerPoolInput) {
  const pendingById = new Map<number, Pending>()
  let pool: PooledWorker[] = []
  const queue: number[] = []
  let nextId = 0
  let isTerminated = false

  function enqueue(createRequest: (id: number) => WorkerRequest) {
    const id = nextId
    nextId += 1
    return new Promise<unknown>((resolve, reject) => {
      if (isTerminated) {
        reject(new Error('The worker pool was terminated'))
        return
      }
      const enqueuedAt = performance.now()
      pendingById.set(id, {
        resolve,
        reject,
        request: createRequest(id),
        attempts: 1,
        enqueuedAt,
        postedAt: enqueuedAt,
      })
      queue.push(id)
      dispatch()
    })
  }

  function dispatch() {
    ensurePool()
    for (const pooled of pool) {
      if (pooled.requestId !== undefined) continue
      const id = queue.shift()
      if (id === undefined) return
      const pending = pendingById.get(id)
      if (pending === undefined) continue
      pooled.requestId = id
      pooled.worker.ref()
      postRequest({ worker: pooled.worker, request: pending.request, pending })
    }
  }

  function ensurePool() {
    if (isTerminated) return
    while (pool.length < size) pool.push(startWorker())
  }

  function terminate() {
    isTerminated = true
    for (const pooled of pool) retire(pooled)
    queue.length = 0
    for (const pending of pendingById.values())
      pending.reject(new Error('The worker pool was terminated'))
    pendingById.clear()
  }

  function startWorker(): PooledWorker {
    const worker = new Worker(workerUrl.href)
    const pooled: PooledWorker = {
      worker,
      requestId: undefined,
      isRetired: false,
    }
    worker.addEventListener(
      'message',
      (event: MessageEvent<WorkerResponse>) => {
        receive({ pooled, response: event.data })
      },
    )
    worker.addEventListener('error', (event: ErrorEvent) => {
      event.preventDefault()
      failWorker({ pooled, reason: event.message })
    })
    worker.addEventListener('close', () => {
      failWorker({ pooled, reason: 'the worker exited' })
    })
    worker.unref()
    return pooled
  }

  function receive({ pooled, response }: ReceiveInput) {
    if (pooled.isRetired) return
    const { crashedPasses = [] } = response
    const pending = pendingById.get(response.id)
    const receivedAt = performance.now()
    pooled.requestId = undefined
    if (crashedPasses.length > 0) {
      countProbe({ name: 'pool.router-crashes', value: crashedPasses.length })
      retire(pooled)
    } else pooled.worker.unref()

    const isRetried =
      pending === undefined || crashedPasses.length === 0
        ? false
        : retry({ pending, skippedPasses: crashedPasses })
    if (response.profile !== undefined)
      recordWorkerProfile({
        profile: response.profile,
        pending,
        receivedAt,
        isAccepted: !isRetried,
      })
    if (pending !== undefined && !isRetried) settle({ pending, response })
    dispatch()
  }

  function settle({ pending, response }: SettleInput) {
    pendingById.delete(pending.request.id)
    if (response.error === undefined) pending.resolve(response.result)
    else pending.reject(new Error(response.error))
  }

  function failWorker({ pooled, reason }: FailWorkerInput) {
    if (pooled.isRetired) return
    const pending =
      pooled.requestId === undefined
        ? undefined
        : pendingById.get(pooled.requestId)
    retire(pooled)
    if (pending !== undefined) settleFailed({ pending, reason })
    dispatch()
  }

  function settleFailed({ pending, reason }: SettleFailedInput) {
    if (retry({ pending, skippedPasses: [] })) return
    pendingById.delete(pending.request.id)
    pending.reject(
      new Error(
        `A worker died ${maxAttempts} times on a ${pending.request.kind} request: ${reason}`,
      ),
    )
  }

  function retire(pooled: PooledWorker) {
    pooled.isRetired = true
    pooled.requestId = undefined
    pool = pool.filter((other) => other !== pooled)
    pooled.worker.terminate()
  }

  function retry({ pending, skippedPasses }: RetryInput) {
    if (pending.attempts >= maxAttempts) return false
    pending.attempts += 1
    pending.request = {
      ...pending.request,
      skippedPasses: [
        ...new Set([...pending.request.skippedPasses, ...skippedPasses]),
      ],
    }
    queue.unshift(pending.request.id)
    return true
  }

  return {
    terminate,
    runSeedJobs: (jobs) =>
      Promise.all(
        jobs.map(
          (job) =>
            enqueue((id) => ({
              id,
              kind: 'seed',
              job,
              profile: isProbeEnabled(),
              skippedPasses: [],
            })) as Promise<SeedResult>,
        ),
      ),
    evaluateStates: ({ states, ...job }) =>
      runInBatches({
        size,
        items: states,
        run: (batch) =>
          enqueue((id) => ({
            id,
            kind: 'evaluate',
            job: { ...job, states: batch },
            profile: isProbeEnabled(),
            skippedPasses: [],
          })) as Promise<FullCandidate[]>,
      }),
    evaluatePositions: ({ layouts, ...job }) =>
      runInBatches({
        size,
        items: layouts,
        run: (batch) =>
          enqueue((id) => ({
            id,
            kind: 'evaluate-positions',
            job: { ...job, layouts: batch },
            profile: isProbeEnabled(),
            skippedPasses: [],
          })) as Promise<PositionsScore[]>,
      }),
  } satisfies EvaluationPool & { terminate: () => void }
}

interface RunInBatchesInput<Item, Result> {
  size: number
  items: Item[]
  run: (batch: Item[]) => Promise<Result[]>
}

async function runInBatches<Item, Result>({
  size,
  items,
  run,
}: RunInBatchesInput<Item, Result>) {
  const batchCount = Math.min(items.length, size)
  const batches = Array.from({ length: batchCount }, (_, batchIndex) =>
    items.filter((_, index) => index % batchCount === batchIndex),
  )
  const results = await Promise.all(batches.map((batch) => run(batch)))
  return items.flatMap((_, index) => {
    const result = results[index % batchCount]?.[Math.floor(index / batchCount)]
    return result === undefined ? [] : [result]
  })
}

function getDefaultPoolSize() {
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
    name: `pool.${pending.request.kind}.queue-wait`,
    ms: postedAt - pending.enqueuedAt,
  })
}

interface RecordWorkerProfileInput {
  profile: WorkerProfile
  pending: Pending | undefined
  receivedAt: number
  isAccepted: boolean
}

function recordWorkerProfile({
  profile,
  pending,
  receivedAt,
  isAccepted,
}: RecordWorkerProfileInput) {
  if (isAccepted) mergeProbeSnapshot(profile.snapshot)
  if (pending === undefined) return
  const prefix = `pool.${pending.request.kind}`
  if (!isAccepted)
    countProbe({ name: `${prefix}.discarded-attempts`, value: 1 })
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
