import { describe, expect, test } from 'bun:test'

import { createWorkerPool } from '#src/adapters/worker-pool/index'

import { makeSchema } from './support'

const workerUrl = new URL('fakes/flaky-worker.ts', import.meta.url)

interface EvaluateAsInput {
  pool: ReturnType<typeof createWorkerPool>
  name: string
}

async function evaluateAs({ pool, name }: EvaluateAsInput): Promise<unknown> {
  return pool.evaluatePositions({
    schema: { ...makeSchema({ tables: [] }), name },
    layouts: [new Map()],
  })
}

describe('worker pool crash handling', () => {
  test('a worker whose router crashed is replaced and the request retried without the crashed pass', async () => {
    const pool = createWorkerPool({ workerUrl, size: 1 })

    expect(await evaluateAs({ pool, name: 'crash-once' })).toStrictEqual([
      { skippedPasses: ['scene'], hasCrashed: false },
    ])
    expect(await evaluateAs({ pool, name: 'ok' })).toStrictEqual([
      { skippedPasses: [], hasCrashed: false },
    ])
  })

  test.each(['throw', 'exit'])(
    'a request whose worker keeps dying (%s) rejects instead of hanging, and the pool recovers',
    async (name) => {
      const pool = createWorkerPool({ workerUrl, size: 1 })

      const failure = await evaluateAs({ pool, name }).then(
        () => undefined,
        (error: unknown) => error,
      )
      expect(String(failure)).toMatch(/died 4 times/)
      expect(await evaluateAs({ pool, name: 'ok' })).toStrictEqual([
        { skippedPasses: [], hasCrashed: false },
      ])
    },
    20_000,
  )
})
