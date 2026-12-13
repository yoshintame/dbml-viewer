import { omit } from 'es-toolkit'
import type { Avoid } from 'libavoid-js'

import { toLayoutFile } from '#src/layout/index'
import type { Metrics } from '#src/metrics/index'
import {
  optimizeLayout,
  type OptimizerStats,
  type OptimizerTuning,
} from '#src/optimizer/index'
import {
  getProbeSnapshot,
  measure,
  type ProbeSnapshot,
  resetProbe,
  setProbeEnabled,
} from '#src/probe/index'
import { renderSvg } from '#src/render/index'
import { parseDbml } from '#src/schema/index'

export interface ProfileOptions {
  seed: number
  iterationScale: number
  seedCount: number
  parallel: boolean
  autoClusters: boolean
  refinePasses: number
  tuning: OptimizerTuning
}

export interface FixtureProfile {
  fixture: string
  tables: number
  refs: number
  groups: number
  clusters: number
  options: ProfileOptions
  wallMs: { parse: number; optimize: number }
  probe: ProbeSnapshot
  stats: Omit<OptimizerStats, 'candidateScores'>
  score: number
  metrics: Metrics
  memory: { maxRssMb: number; rssMb: number; heapUsedMb: number }
}

interface ProfileFixtureInput {
  name: string
  dbmlPath: string
  avoid: Avoid
  options: ProfileOptions
  layoutPath: string | undefined
}

export async function profileFixture({
  name,
  dbmlPath,
  avoid,
  options,
  layoutPath,
}: ProfileFixtureInput): Promise<FixtureProfile> {
  const source = await Bun.file(dbmlPath).text()
  setProbeEnabled(true)
  resetProbe()

  const parsedAt = performance.now()
  const schema = measure('parse', () => parseDbml({ name, source }))
  const parseMs = performance.now() - parsedAt
  const optimizedAt = performance.now()
  const result = await optimizeLayout({
    schema,
    avoid,
    seed: options.seed,
    iterationScale: options.iterationScale,
    seedCount: options.seedCount,
    parallel: options.parallel,
    autoClusters: options.autoClusters,
    refinePasses: options.refinePasses,
    tuning: options.tuning,
  })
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
