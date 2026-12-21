import { describe, expect, test } from 'bun:test'

import type { Avoid } from 'libavoid-js'

import { createLibavoidRouter } from '#src/adapters/libavoid/index'
import { routeManhattan } from '#src/features/layout/index'

import { makeRef, makeSchema, makeTable, positionsOf } from './support'

const schema = makeSchema({
  tables: [makeTable('a'), makeTable('b'), makeTable('c')],
  refs: [
    makeRef({ id: 'b-a', from: 'b', to: 'a' }),
    makeRef({ id: 'c-a', from: 'c', to: 'a' }),
  ],
})
const positions = positionsOf({
  a: { x: 0, y: 0 },
  b: { x: 400, y: 0 },
  c: { x: 400, y: 200 },
})

function placeholder() {
  return undefined
}

function createCrashingAvoid() {
  const calls = { transactions: 0 }
  const node = (): unknown =>
    new Proxy(placeholder, {
      get: (_target, property) =>
        property === 'processTransaction'
          ? () => {
              calls.transactions += 1
              throw new WebAssembly.RuntimeError(
                'Aborted(Out of bounds memory access)',
              )
            }
          : node(),
      apply: () => node(),
      construct: () => node() as object,
    })
  return { avoid: node() as Avoid, calls }
}

describe('libavoid crash guard', () => {
  test('a WASM abort falls back to Manhattan routes, is reported and the aborted instance is not called again', () => {
    const { avoid, calls } = createCrashingAvoid()
    const router = createLibavoidRouter(avoid)
    const manhattan = routeManhattan({ schema, positions })

    expect(
      router.routeEdges({
        schema,
        positions,
        nudgedFallback: true,
        markSpacing: true,
      }),
    ).toStrictEqual(manhattan)
    expect(router.getCrashedPasses()).toHaveLength(1)
    expect(
      router.routeEdges({
        schema,
        positions,
        nudgedFallback: true,
        markSpacing: true,
      }),
    ).toStrictEqual(manhattan)
    expect(calls.transactions).toBe(1)
  })

  test('a pass that crashed before is skipped on a fresh instance', () => {
    const crashed = createLibavoidRouter(createCrashingAvoid().avoid)
    crashed.routeEdges({
      schema,
      positions,
      nudgedFallback: false,
      markSpacing: false,
    })
    const fresh = createCrashingAvoid()
    const router = createLibavoidRouter(fresh.avoid, {
      skippedPasses: crashed.getCrashedPasses(),
    })

    expect(
      router.routeEdges({
        schema,
        positions,
        nudgedFallback: false,
        markSpacing: false,
      }),
    ).toStrictEqual(routeManhattan({ schema, positions }))
    expect(fresh.calls.transactions).toBe(0)
    expect(router.getCrashedPasses()).toStrictEqual([])
  })

  test('errors that are not WASM aborts still throw', () => {
    const throwing = new Proxy(() => undefined, {
      get: () => {
        throw new Error('A bug in the adapter')
      },
    })

    expect(() =>
      createLibavoidRouter(throwing as unknown as Avoid).routeEdges({
        schema,
        positions,
        nudgedFallback: false,
        markSpacing: false,
      }),
    ).toThrow('A bug in the adapter')
  })
})
