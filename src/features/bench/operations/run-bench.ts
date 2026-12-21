import { getHandPositions } from '#src/features/bench/model/hand'
import {
  type Fixture,
  type LabelledResult,
  type SchemaResult,
  Variant,
  type VariantResult,
} from '#src/features/bench/model/model'
import {
  evaluateLayout,
  getRouteLayout,
  type LayoutDeps,
  layoutSchema,
  type Positions,
} from '#src/features/layout/index'
import { createRandom, hashString } from '#src/shared/random/index'

import { findFixtures, readFixtureSchema } from './fixtures'
import { prepareBenchOutDir } from './out-dir'
import {
  writeIndex,
  writeKeys,
  writeMetricsReport,
  writeSchemaOutputs,
} from './report'
import { runStabilityScenarios } from './stability'

export interface RunBenchInput {
  fixturesRoot: string
  outDir: string
  allowedOutRoot: string
  seed: number
  only: string[] | undefined
  stabilityFixtures: string[]
  iterationScale: number
  refinePasses?: number | undefined
}

export type RunBenchOutcome =
  | { kind: 'done'; schemaResults: SchemaResult[] }
  | { kind: 'unknown-fixtures'; unknown: string[]; available: string[] }

export async function runBench(
  deps: LayoutDeps,
  input: RunBenchInput,
): Promise<RunBenchOutcome> {
  const available = await findFixtures(input.fixturesRoot)
  const names = new Set(available.map((fixture) => fixture.name))
  const unknown = (input.only ?? []).filter((name) => !names.has(name))
  if (unknown.length > 0)
    return {
      kind: 'unknown-fixtures',
      unknown,
      available: available.map((fixture) => fixture.name),
    }
  const fixtures = available.filter((fixture) =>
    input.only === undefined ? true : input.only.includes(fixture.name),
  )
  await prepareBenchOutDir({
    outDir: input.outDir,
    allowedRoot: input.allowedOutRoot,
  })

  const schemaResults: SchemaResult[] = []
  for (const fixture of fixtures) {
    console.log({ fixture: fixture.name })
    const schemaResult = await runFixture({ ...input, deps, fixture })
    await writeSchemaOutputs({ outDir: input.outDir, schemaResult })
    schemaResults.push(schemaResult)
  }

  await writeMetricsReport({
    outDir: input.outDir,
    schemaResults,
  })
  await writeKeys({ outDir: input.outDir, schemaResults })
  await writeIndex({ outDir: input.outDir, schemaResults })
  return { kind: 'done', schemaResults }
}

interface RunFixtureInput extends RunBenchInput {
  deps: LayoutDeps
  fixture: Fixture
}

async function runFixture({
  deps,
  fixture,
  seed,
  stabilityFixtures,
  iterationScale,
  refinePasses,
}: RunFixtureInput): Promise<SchemaResult> {
  const schema = await readFixtureSchema(fixture)
  const results: VariantResult[] = []
  const route = getRouteLayout({ routeEdges: deps.router.routeEdges })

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
  await addBaseline(Variant.ElkLayered, () => deps.startLayouts.layered(schema))
  await addBaseline(Variant.ElkStress, () => deps.startLayouts.stress(schema))

  for (const [variant, autoClusters] of [
    [Variant.Optimizer, true],
    [Variant.OptimizerFlat, false],
  ] as const) {
    const optimized = await layoutSchema(deps, {
      schema,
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
    ? await runStabilityScenarios(deps, {
        schema,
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
