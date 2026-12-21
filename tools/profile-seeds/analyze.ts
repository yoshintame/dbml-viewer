import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { FixtureProfile } from '#src/features/profile/index'

interface Run {
  seed: number
  score: number
  crossings: number
  bends: number
  length: number
  hard: number
  wallS: number
  libavoidCpuS: number
}

const root = process.argv[2] ?? 'out/seeds'
const fixtures = process.argv.slice(3)

for (const fixture of fixtures.length > 0 ? fixtures : await readdir(root)) {
  const variants = await readVariants(join(root, fixture))
  const base = variants.get('base')
  if (base === undefined) continue
  console.log(`\n## ${fixture}\n`)
  console.log(
    '| Variant | n | Mean score | Median score | Std score | Mean crossings | Median crossings | Std crossings | Mean bends | Mean length | Hard (max) | Mean wall s | Wall vs base | Mean libavoid CPU s | Mean paired delta % | Worse/better | Wilcoxon p | Wilcoxon p (worse) | Sign p |',
  )
  console.log(
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |',
  )
  const baseBySeed = new Map(base.map((run) => [run.seed, run]))
  const baseWall = mean(base.map((run) => run.wallS))
  for (const [variant, allRuns] of variants) {
    const runs = allRuns.filter((run) => baseBySeed.has(run.seed))
    const paired = runs.flatMap((run) => {
      const reference = baseBySeed.get(run.seed)
      return reference === undefined ? [] : [{ run, reference }]
    })
    const deltas = paired.map(
      ({ run, reference }) => (run.score - reference.score) / reference.score,
    )
    const worse = deltas.filter((delta) => delta > 0).length
    const better = deltas.filter((delta) => delta < 0).length
    const scores = runs.map((run) => run.score)
    const crossings = runs.map((run) => run.crossings)
    const wall = mean(runs.map((run) => run.wallS))
    const wilcoxon = wilcoxonP(deltas)
    console.log(
      `| ${[
        variant,
        runs.length,
        mean(scores).toFixed(0),
        median(scores).toFixed(0),
        std(scores).toFixed(0),
        mean(crossings).toFixed(1),
        median(crossings).toFixed(1),
        std(crossings).toFixed(1),
        mean(runs.map((run) => run.bends)).toFixed(0),
        mean(runs.map((run) => run.length)).toFixed(0),
        Math.max(...runs.map((run) => run.hard)),
        wall.toFixed(1),
        variant === 'base'
          ? ''
          : `${(((wall - baseWall) / baseWall) * 100).toFixed(0)}%`,
        mean(runs.map((run) => run.libavoidCpuS)).toFixed(1),
        variant === 'base' ? '' : (mean(deltas) * 100).toFixed(2),
        variant === 'base' ? '' : `${worse}/${better}`,
        variant === 'base' ? '' : wilcoxon.twoSided.toFixed(3),
        variant === 'base' ? '' : wilcoxon.worse.toFixed(3),
        variant === 'base' ? '' : signP(worse, better).toFixed(3),
      ].join(' | ')} |`,
    )
  }
}

async function readVariants(dir: string) {
  const variants = new Map<string, Run[]>()
  for (const variant of (await readdir(dir)).toSorted(compareVariants)) {
    const runs: Run[] = []
    for (const seedDir of await readdir(join(dir, variant))) {
      const files = (await readdir(join(dir, variant, seedDir))).filter(
        (file) => file.endsWith('.json') && !file.endsWith('.layout.json'),
      )
      for (const file of files) {
        const profile = (await Bun.file(
          join(dir, variant, seedDir, file),
        ).json()) as FixtureProfile
        const { hard, soft } = profile.metrics
        runs.push({
          seed: profile.options.seed,
          score: profile.score,
          crossings: soft.crossings,
          bends: soft.bends,
          length: soft.length,
          hard:
            hard.tableOverlaps +
            hard.edgesThroughTables +
            hard.sharedSegments +
            hard.endpointsOffRow,
          wallS: profile.wallMs.optimize / 1000,
          libavoidCpuS:
            (profile.probe.spans['libavoid.layout']?.ms ?? 0) / 1000,
        })
      }
    }
    variants.set(
      variant,
      runs.toSorted((a, b) => a.seed - b.seed),
    )
  }
  return variants
}

function compareVariants(a: string, b: string) {
  if (a === 'base') return -1
  if (b === 'base') return 1
  return a.localeCompare(b)
}

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function median(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

function std(values: number[]) {
  const average = mean(values)
  return Math.sqrt(
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) /
      Math.max(1, values.length - 1),
  )
}

function signP(worse: number, better: number) {
  const n = worse + better
  if (n === 0) return 1
  const k = Math.min(worse, better)
  let tail = 0
  for (let i = 0; i <= k; i++) tail += binomial(n, i)
  return Math.min(1, (2 * tail) / 2 ** n)
}

function binomial(n: number, k: number) {
  let result = 1
  for (let i = 1; i <= k; i++) result = (result * (n - k + i)) / i
  return result
}

function wilcoxonP(deltas: number[]) {
  const nonZero = deltas.filter((delta) => delta !== 0)
  const n = nonZero.length
  if (n === 0) return { twoSided: 1, worse: 1 }
  const ranked = nonZero
    .map((delta, index) => ({ index, size: Math.abs(delta) }))
    .toSorted((a, b) => a.size - b.size)
  const ranks = Array.from({ length: n }, () => 0)
  for (let start = 0; start < n;) {
    let end = start
    while (end + 1 < n && ranked[end + 1]?.size === ranked[start]?.size) end++
    for (let i = start; i <= end; i++) {
      const item = ranked[i]
      if (item !== undefined) ranks[item.index] = (start + end) / 2 + 1
    }
    start = end + 1
  }
  const observed = nonZero.reduce(
    (sum, delta, index) => sum + (delta > 0 ? (ranks[index] ?? 0) : 0),
    0,
  )
  const total = ranks.reduce((sum, rank) => sum + rank, 0)
  const distance = Math.abs(observed - total / 2)
  let extreme = 0
  let atLeast = 0
  for (let mask = 0; mask < 2 ** n; mask++) {
    let positive = 0
    for (let i = 0; i < n; i++) if (mask & (1 << i)) positive += ranks[i] ?? 0
    if (Math.abs(positive - total / 2) >= distance - 1e-9) extreme++
    if (positive >= observed - 1e-9) atLeast++
  }
  return { twoSided: extreme / 2 ** n, worse: atLeast / 2 ** n }
}
