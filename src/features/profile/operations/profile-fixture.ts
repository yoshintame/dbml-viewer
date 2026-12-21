import { omit } from 'es-toolkit'

import {
  createInlinePool,
  type LayoutDeps,
  layoutSchema,
  toLayoutFile,
} from '#src/features/layout/index'
import type {
  FixtureProfile,
  ProfileOptions,
} from '#src/features/profile/model/fixture-profile'
import { renderSvg } from '#src/features/render/index'
import { parseDbml } from '#src/features/schema/index'
import {
  getProbeSnapshot,
  measure,
  resetProbe,
  setProbeEnabled,
} from '#src/shared/probe/index'

interface ProfileFixtureInput {
  name: string
  dbmlPath: string
  options: ProfileOptions
  layoutPath: string | undefined
}

export async function profileFixture(
  deps: LayoutDeps,
  { name, dbmlPath, options, layoutPath }: ProfileFixtureInput,
): Promise<FixtureProfile> {
  const source = await Bun.file(dbmlPath).text()
  setProbeEnabled(true)
  resetProbe()

  const parsedAt = performance.now()
  const schema = measure('parse', () => parseDbml({ name, source }))
  const parseMs = performance.now() - parsedAt
  const optimizedAt = performance.now()
  const result = await layoutSchema(
    {
      ...deps,
      pool: options.parallel
        ? deps.pool
        : createInlinePool(deps.router.routeEdges),
    },
    {
      schema,
      seed: options.seed,
      iterationScale: options.iterationScale,
      seedCount: options.seedCount,
      autoClusters: options.autoClusters,
      refinePasses: options.refinePasses,
      tuning: options.tuning,
    },
  )
  const optimizeMs = performance.now() - optimizedAt
  const probe = getProbeSnapshot()
  setProbeEnabled(false)

  if (layoutPath !== undefined) {
    const laidOut = { ...schema, clusters: result.clusters }
    await Bun.write(
      layoutPath,
      `${JSON.stringify(toLayoutFile({ schema: laidOut, positions: result.positions, edges: result.edges }))}\n`,
    )
    await Bun.write(
      layoutPath.replace(/\.json$/, '.svg'),
      renderSvg({
        schema: laidOut,
        positions: result.positions,
        edges: result.edges,
      }),
    )
  }

  const stats = omit(result.stats, ['candidateScores'])
  const memory = process.memoryUsage()
  return {
    fixture: name,
    tables: schema.tables.length,
    refs: schema.refs.length,
    groups: schema.groups.length,
    clusters: result.clusters.length,
    options,
    wallMs: { parse: parseMs, optimize: optimizeMs },
    probe,
    stats,
    score: result.score.total,
    metrics: result.metrics,
    memory: {
      maxRssMb: process.resourceUsage().maxRSS / 1024,
      rssMb: memory.rss / 1024 / 1024,
      heapUsedMb: memory.heapUsed / 1024 / 1024,
    },
  }
}
