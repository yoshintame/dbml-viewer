import { mkdir, rm } from 'node:fs/promises'

import type { Avoid } from 'libavoid-js'

import {
  compactLayout,
  getHandPositions,
  layoutWithHola,
} from '#src/baselines/index'
import { layoutWithElkLayered, layoutWithElkStress } from '#src/engines/index'
import type { Positions } from '#src/geometry/index'
import { evaluateLayout } from '#src/metrics/index'
import { optimizeLayout } from '#src/optimizer/index'
import { createRandom, hashString } from '#src/random/index'
import { createLibavoidRouter } from '#src/routing/index'
import { parseDbml } from '#src/schema/index'
import { runStabilityScenarios } from '#src/stability/index'

import { findFixtures, type Fixture } from './fixtures'
import {
  type LabelledResult,
  type SchemaResult,
  Variant,
  type VariantResult,
} from './model'
import {
  writeIndex,
  writeKeys,
  writeMetricsReport,
  writeSchemaOutputs,
} from './report'

export interface RunBenchInput {
  fixturesRoot: string
  outDir: string
  avoid: Avoid
  seed: number
  only: string[] | undefined
  holaPath: string | undefined
  stabilityFixtures: string[]
  iterationScale: number
  refinePasses?: number | undefined
}

export async function runBench(input: RunBenchInput) {
  const fixtures = (await findFixtures(input.fixturesRoot)).filter((fixture) =>
    input.only === undefined ? true : input.only.includes(fixture.name),
  )
  await rm(input.outDir, { recursive: true, force: true })
  await mkdir(input.outDir, { recursive: true })

  const schemaResults: SchemaResult[] = []
  for (const fixture of fixtures) {
    console.log({ fixture: fixture.name })
    const schemaResult = await runFixture({ ...input, fixture })
    await writeSchemaOutputs({ outDir: input.outDir, schemaResult })
    schemaResults.push(schemaResult)
  }

  await writeMetricsReport({
    outDir: input.outDir,
    schemaResults,
    holaPath: input.holaPath,
  })
  await writeKeys({ outDir: input.outDir, schemaResults })
  await writeIndex({ outDir: input.outDir, schemaResults })
  return schemaResults
}

interface RunFixtureInput extends RunBenchInput {
  fixture: Fixture
}

async function runFixture({
  fixture,
  avoid,
  seed,
  holaPath,
  stabilityFixtures,
  iterationScale,
  refinePasses,
}: RunFixtureInput): Promise<SchemaResult> {
  const schema = parseDbml({
    name: fixture.name,
    source: await Bun.file(fixture.dbmlPath).text(),
  })
  const results: VariantResult[] = []
  const route = createLibavoidRouter(avoid)

  async function addBaseline(
    variant: Variant,
    getPositions: () => Promise<Positions>,
    note = '',
  ) {
    const startedAt = performance.now()
    const positions = await getPositions()
    const { routingMs, ...evaluation } = evaluateLayout({
      schema,
      positions,
      route,
    })
    results.push({
      variant,
      positions,
      ...evaluation,
      runtimeMs: performance.now() - startedAt,
      routingMs: [routingMs],
      clusters: [],
      note,
    })
  }

  const { dbdiagramPath } = fixture
  if (dbdiagramPath !== undefined) {
    const dbdiagramSource = await Bun.file(dbdiagramPath).text()
    await addBaseline(
      Variant.Hand,
      () => Promise.resolve(getHandPositions({ schema, dbdiagramSource })),
      'routing by libavoid, not dbdiagram',
    )
  }
  await addBaseline(Variant.ElkLayered, () => layoutWithElkLayered(schema))
  await addBaseline(Variant.ElkStress, () => layoutWithElkStress(schema))
  if (holaPath !== undefined)
    await addBaseline(
      Variant.Hola,
      async () =>
        compactLayout({
          schema,
          positions: await layoutWithHola({ schema, binaryPath: holaPath }),
        }),
      'HOLA positions compacted by order-keeping x and y sweeps to the optimizer gaps',
    )

  for (const [variant, autoClusters] of [
    [Variant.Optimizer, true],
    [Variant.OptimizerFlat, false],
  ] as const) {
    const optimized = await optimizeLayout({
      schema,
      avoid,
      seed,
      iterationScale,
      autoClusters,
      refinePasses,
    })
    results.push({
      ...optimized,
      variant,
      note: [
        autoClusters
          ? `${optimized.clusters.length} auto-clusters`
          : 'no auto-clusters',
        `${optimized.stats.seeds.length} seeds (best ${optimized.stats.bestSeed})`,
        `${optimized.stats.cheapEvaluations} estimates`,
        `${optimized.stats.fullEvaluations} libavoid evaluations`,
      ].join(', '),
    })
  }

  const stability = stabilityFixtures.includes(fixture.name)
    ? await runStabilityScenarios({
        schema,
        avoid,
        seed,
        iterationScale,
        refinePasses,
      })
    : undefined

  return {
    fixture,
    schema,
    labelled: getShuffledLabels({ name: fixture.name, results }),
    stability,
  }
}

interface GetShuffledLabelsInput {
  name: string
  results: VariantResult[]
}

function getShuffledLabels({
  name,
  results,
}: GetShuffledLabelsInput): LabelledResult[] {
  const random = createRandom(hashString(name))
  const shuffled = [...results]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = random.int(index + 1)
    const current = shuffled[index]
    const other = shuffled[swapIndex]
    if (current === undefined || other === undefined) continue
    shuffled[index] = other
    shuffled[swapIndex] = current
  }
  return shuffled.map((result, index) => ({
    label: String.fromCodePoint(65 + index),
    result,
  }))
}
