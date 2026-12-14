import { describe, expect, test } from 'bun:test'

import { inferClusters } from '#src/analysis/index'
import { getDisplacement, optimizeLayout } from '#src/optimizer/index'
import { getGroupGridState, getStateFromPositions } from '#src/optimizer/start'
import { realizeState } from '#src/optimizer/state'
import { getProbeSnapshot, resetProbe, setProbeEnabled } from '#src/probe/index'
import { loadAvoid } from '#src/routing/index'
import { parseDbml, type Schema } from '#src/schema/index'
import { applySchemaEdit, SchemaEdit } from '#src/stability/index'

async function loadFixture(name: string): Promise<Schema> {
  return parseDbml({
    name,
    source: await Bun.file(`fixtures/public/${name}.dbml`).text(),
  })
}

const quick = 0.25

describe('column state', () => {
  test('reading a realized state back from its positions reproduces the same positions', async () => {
    const schema = await loadFixture('sakila')
    const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
    const optimized = await optimizeLayout({
      schema,
      avoid: await loadAvoid(),
      seed: 3,
      iterationScale: quick,
    })
    const grid = realizeState({ state: getGroupGridState(schema), tablesById })

    for (const positions of [grid, optimized.positions]) {
      const roundTrip = realizeState({
        state: getStateFromPositions({ schema, positions }),
        tablesById,
      })
      expect(roundTrip).toEqual(positions)
    }
  }, 60_000)

  test.each(['chinook', 'wide-world-importers'])(
    'the round trip also holds with auto-clusters nested in groups (%s)',
    async (name) => {
      const parsed = await loadFixture(name)
      const schema = { ...parsed, clusters: inferClusters(parsed) }
      const tablesById = new Map(
        schema.tables.map((table) => [table.id, table]),
      )
      const optimized = await optimizeLayout({
        schema: parsed,
        avoid: await loadAvoid(),
        seed: 3,
        iterationScale: quick,
        seedCount: 2,
      })
      const grid = realizeState({
        state: getGroupGridState(schema),
        tablesById,
      })

      expect(optimized.clusters).toEqual(schema.clusters)
      for (const positions of [grid, optimized.positions]) {
        const roundTrip = realizeState({
          state: getStateFromPositions({ schema, positions }),
          tablesById,
        })
        expect(roundTrip).toEqual(positions)
      }
    },
    60_000,
  )
})

describe('determinism', () => {
  test('the same schema and seed give identical positions, routes and scores', async () => {
    const schema = await loadFixture('northwind')
    const avoid = await loadAvoid()
    const first = await optimizeLayout({
      schema,
      avoid,
      seed: 7,
      iterationScale: quick,
    })
    const second = await optimizeLayout({
      schema,
      avoid,
      seed: 7,
      iterationScale: quick,
    })

    expect([...second.positions]).toEqual([...first.positions])
    expect(second.edges).toEqual(first.edges)
    expect(second.score).toEqual(first.score)
  }, 60_000)

  test('a multi-seed run picks the same best seed and layout twice, in workers and inline', async () => {
    const schema = await loadFixture('chinook')
    const avoid = await loadAvoid()
    const run = (parallel: boolean) =>
      optimizeLayout({
        schema,
        avoid,
        seed: 2,
        iterationScale: quick,
        seedCount: 3,
        parallel,
      })
    const [first, second, inline] = [
      await run(true),
      await run(true),
      await run(false),
    ]

    expect(first.stats.seeds.map(({ seed }) => seed)).toEqual([6, 7, 8])
    for (const other of [second, inline]) {
      expect(other.stats.seeds).toEqual(first.stats.seeds)
      expect(other.stats.bestSeed).toBe(first.stats.bestSeed)
      expect([...other.positions]).toEqual([...first.positions])
      expect(other.edges).toEqual(first.edges)
      expect(other.score).toEqual(first.score)
    }
    expect(first.score.total).toBe(
      Math.min(...first.stats.seeds.map(({ score }) => score)),
    )
    expect(first.stats.finalRoute?.finalScore).toBe(first.score.total)
  }, 60_000)
  test('the tunings switched off stay deterministic, in workers and inline', async () => {
    const schema = await loadFixture('chinook')
    const avoid = await loadAvoid()
    const run = (parallel: boolean) =>
      optimizeLayout({
        schema,
        avoid,
        seed: 2,
        iterationScale: quick,
        seedCount: 2,
        parallel,
        refinePasses: 1,
        tuning: { finalNudgeOnly: false, refinePrefilter: 0 },
      })
    const [first, second, inline] = [
      await run(true),
      await run(true),
      await run(false),
    ]

    for (const other of [second, inline]) {
      expect(other.stats.bestSeed).toBe(first.stats.bestSeed)
      expect([...other.positions]).toEqual([...first.positions])
      expect(other.edges).toEqual(first.edges)
      expect(other.score).toEqual(first.score)
    }
    expect(first.stats.finalRoute).toBeUndefined()
  }, 60_000)
  test('profiling probes record phases without changing the result', async () => {
    const schema = await loadFixture('chinook')
    const avoid = await loadAvoid()
    const run = () =>
      optimizeLayout({
        schema,
        avoid,
        seed: 3,
        iterationScale: quick,
        seedCount: 2,
        tuning: { refinePrefilter: 0 },
      })
    const plain = await run()
    setProbeEnabled(true)
    resetProbe()
    const probed = await run().finally(() => {
      setProbeEnabled(false)
    })
    const { spans } = getProbeSnapshot()

    expect([...probed.positions]).toEqual([...plain.positions])
    expect(probed.edges).toEqual(plain.edges)
    expect(probed.score).toEqual(plain.score)
    expect(spans['cheap.eval']?.calls).toBe(probed.stats.cheapEvaluations)
    expect(spans['full.eval']?.calls).toBe(probed.stats.fullEvaluations)
  }, 60_000)
})

describe('stability', () => {
  test.each([
    SchemaEdit.RenameField,
    SchemaEdit.DeleteField,
    SchemaEdit.AddRef,
  ])(
    '%s keeps every pre-existing sakila table in place when the previous layout is given',
    async (edit) => {
      const schema = await loadFixture('sakila')
      const avoid = await loadAvoid()
      const base = await optimizeLayout({
        schema,
        avoid,
        seed: 1,
        iterationScale: quick,
      })
      const edited = applySchemaEdit({ schema, edit })
      const next = await optimizeLayout({
        schema: edited,
        avoid,
        seed: 1,
        previous: base.positions,
        iterationScale: quick,
      })

      expect(
        getDisplacement({ previous: base.positions, next: next.positions })
          .movedTables,
      ).toBe(0)
    },
    60_000,
  )

  test('adding a table moves at most two pre-existing tables, while a fresh re-layout with the same seed moves most of them', async () => {
    const schema = await loadFixture('sakila')
    const avoid = await loadAvoid()
    const base = await optimizeLayout({
      schema,
      avoid,
      seed: 1,
      iterationScale: quick,
    })
    const edited = applySchemaEdit({ schema, edit: SchemaEdit.AddTable })
    const anchored = await optimizeLayout({
      schema: edited,
      avoid,
      seed: 1,
      previous: base.positions,
      iterationScale: quick,
    })
    const fresh = await optimizeLayout({
      schema: edited,
      avoid,
      seed: 1,
      iterationScale: quick,
    })

    expect(anchored.positions.has('edit_audit_event')).toBe(true)
    expect(
      getDisplacement({ previous: base.positions, next: anchored.positions })
        .movedTables,
    ).toBeLessThanOrEqual(2)
    expect(
      getDisplacement({ previous: base.positions, next: fresh.positions })
        .movedTables,
    ).toBeGreaterThan(8)
  }, 60_000)
})

describe('schema edits', () => {
  test('deleting a field drops an unreferenced column and shifts later ref field indexes', async () => {
    const schema = await loadFixture('sakila')
    const edited = applySchemaEdit({ schema, edit: SchemaEdit.DeleteField })
    const changed = edited.tables.filter(
      (table, index) =>
        table.fields.length !== schema.tables[index]?.fields.length,
    )

    expect(changed.map((table) => table.id)).toEqual(['film'])
    for (const ref of edited.refs) {
      const original = schema.refs.find((candidate) => candidate.id === ref.id)
      const fieldName = (end: typeof ref.source, tables: Schema['tables']) =>
        tables.find((table) => table.id === end.tableId)?.fields[end.fieldIndex]
          ?.name
      expect([
        fieldName(ref.source, edited.tables),
        fieldName(ref.target, edited.tables),
      ]).toEqual([
        original === undefined
          ? undefined
          : fieldName(original.source, schema.tables),
        original === undefined
          ? undefined
          : fieldName(original.target, schema.tables),
      ])
    }
  })
})
