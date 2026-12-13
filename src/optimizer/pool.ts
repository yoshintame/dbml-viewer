import { serialize } from 'bun:jsc'

import type { Avoid } from 'libavoid-js'

import type { Positions } from '#src/geometry/index'
import {
  countProbe,
  isProbeEnabled,
  mergeProbeSnapshot,
  recordProbe,
} from '#src/probe/index'
import type { LibavoidRouteOptions } from '#src/routing/index'
import type { Schema } from '#src/schema/index'

import type { FullCandidate } from './phases'
import {
  evaluatePositionsJob,
  evaluateStatesJob,
  type PositionsScore,
  runSeedJob,
  type SeedJob,
  type SeedResult,
} from './search'
import type { ColumnsState } from './state'
import type { WorkerProfile, WorkerRequest } from './worker'

interface WorkerResponse {
  id: number
  result?: unknown
  error?: string
  profile?: WorkerProfile
}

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
        enqueue((id) => ({
          id,
          kind: 'seed',
          job,
          profile: isProbeEnabled(),
        })) as Promise<SeedResult>,
    ),
  )
}

interface EvaluateStatesInput {
  schema: Schema
  routeOptions: LibavoidRouteOptions
  previous: Positions | undefined
  states: ColumnsState[]
  avoid: Avoid
  parallel: boolean
}

export async function evaluateStates({
  schema,
  routeOptions,
  previous,
  states,
  avoid,
  parallel,
}: EvaluateStatesInput): Promise<FullCandidate[]> {
  if (!parallel)
    return evaluateStatesJob({
      job: { schema, routeOptions, previous, states },
      avoid,
    })
  return runInBatches({
    items: states,
    run: (batch) =>
      enqueue((id) => ({
        id,
        kind: 'evaluate',
        job: { schema, routeOptions, previous, states: batch },
        profile: isProbeEnabled(),
      })) as Promise<FullCandidate[]>,
  })
}

interface EvaluatePositionsInput {
  schema: Schema
  layouts: Positions[]
  avoid: Avoid
  parallel: boolean
}

export async function evaluatePositions({
  schema,
  layouts,
  avoid,
  parallel,
}: EvaluatePositionsInput): Promise<PositionsScore[]> {
  if (!parallel)
    return evaluatePositionsJob({ job: { schema, layouts }, avoid })
  return runInBatches({
    items: layouts,
    run: (batch) =>
      enqueue((id) => ({
        id,
        kind: 'evaluate-positions',
        job: { schema, layouts: batch },
        profile: isProbeEnabled(),
      })) as Promise<PositionsScore[]>,
  })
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
    postRequest({ worker: pooled.worker, request })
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

interface PostRequestInput {
  worker: Worker
  request: WorkerRequest
}

function postRequest({ worker, request }: PostRequestInput) {
  const pending = pendingById.get(request.id)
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
