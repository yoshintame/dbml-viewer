import type { ProbeEntry } from '#src/shared/probe/index'

import type { FixtureProfile } from './fixture-profile'

enum RowKind {
  Wall = 'wall',
  Cpu = 'cpu',
}

interface PhaseRow {
  label: string
  span: string
  kind: RowKind
  perRef?: boolean
}

const phaseRows: PhaseRow[] = [
  { label: 'parse', span: 'parse', kind: RowKind.Wall },
  {
    label: 'analysis: auto-clusters',
    span: 'analysis.clusters',
    kind: RowKind.Wall,
  },
  {
    label: 'analysis: affinities (per job)',
    span: 'analysis.affinities',
    kind: RowKind.Cpu,
  },
  { label: 'start points (total)', span: 'start.total', kind: RowKind.Wall },
  { label: '  ELK layered', span: 'start.elk-layered', kind: RowKind.Wall },
  { label: '  ELK stress', span: 'start.elk-stress', kind: RowKind.Wall },
  {
    label: '  read back into state',
    span: 'start.read-states',
    kind: RowKind.Wall,
  },
  { label: 'seed jobs (wall)', span: 'seeds.wall', kind: RowKind.Wall },
  { label: '  annealing', span: 'anneal.total', kind: RowKind.Cpu },
  { label: '    cheap evaluation', span: 'cheap.eval', kind: RowKind.Cpu },
  { label: '      realize state', span: 'cheap.realize', kind: RowKind.Cpu },
  { label: '      Manhattan routes', span: 'cheap.route', kind: RowKind.Cpu },
  {
    label: '      metrics + score',
    span: 'cheap.metrics-and-score',
    kind: RowKind.Cpu,
  },
  { label: '    random move', span: 'anneal.move', kind: RowKind.Cpu },
  { label: '    top-K bookkeeping', span: 'anneal.offer', kind: RowKind.Cpu },
  { label: '  top-K full scoring', span: 'topk.total', kind: RowKind.Cpu },
  { label: '  polish', span: 'polish.total', kind: RowKind.Cpu },
  { label: 'refinement (wall)', span: 'refine.wall', kind: RowKind.Wall },
  { label: '  per pass', span: 'refine.pass', kind: RowKind.Wall },
  {
    label: '  slot state generation',
    span: 'refine.slot-states',
    kind: RowKind.Wall,
  },
  {
    label: '  batch evaluation (wall)',
    span: 'refine.evaluate-wall',
    kind: RowKind.Wall,
  },
  {
    label: 'full evaluation (all phases)',
    span: 'full.eval',
    kind: RowKind.Cpu,
  },
  { label: '  realize state', span: 'full.realize', kind: RowKind.Cpu },
  { label: '  libavoid routing', span: 'full.route', kind: RowKind.Cpu },
  {
    label: '  metrics + score',
    span: 'full.metrics-and-score',
    kind: RowKind.Cpu,
  },
  {
    label: 'libavoid layout routing',
    span: 'libavoid.layout',
    kind: RowKind.Cpu,
    perRef: true,
  },
  { label: '  bundled pass', span: 'libavoid.bundled-pass', kind: RowKind.Cpu },
  {
    label: '  nudged re-route pass',
    span: 'libavoid.nudged-pass',
    kind: RowKind.Cpu,
  },
  {
    label: '  router runs (incl. buffer retries)',
    span: 'libavoid.route-once',
    kind: RowKind.Cpu,
    perRef: true,
  },
  {
    label: '    shapes, pins, connectors',
    span: 'libavoid.router-setup',
    kind: RowKind.Cpu,
  },
  {
    label: '    processTransaction',
    span: 'libavoid.process-transaction',
    kind: RowKind.Cpu,
    perRef: true,
  },
  { label: '    read routes', span: 'libavoid.read-routes', kind: RowKind.Cpu },
  {
    label: '    router.delete',
    span: 'libavoid.router-delete',
    kind: RowKind.Cpu,
  },
  {
    label: '  shared-segment check',
    span: 'libavoid.shared-check',
    kind: RowKind.Cpu,
  },
  {
    label: 'channel reordering',
    span: 'routing.reorder-channels',
    kind: RowKind.Cpu,
  },
  {
    label: 'mark spacing',
    span: 'routing.mark-spacing',
    kind: RowKind.Cpu,
  },
  { label: 'metrics: geometry', span: 'metrics.geometry', kind: RowKind.Cpu },
  {
    label: 'metrics: table overlaps',
    span: 'metrics.table-overlaps',
    kind: RowKind.Cpu,
  },
  {
    label: 'metrics: edges through tables',
    span: 'metrics.edges-through-tables',
    kind: RowKind.Cpu,
  },
  {
    label: 'metrics: shared segments',
    span: 'metrics.shared-segments',
    kind: RowKind.Cpu,
  },
  {
    label: 'metrics: endpoints off row',
    span: 'metrics.endpoints-off-row',
    kind: RowKind.Cpu,
  },
  { label: 'metrics: crossings', span: 'metrics.crossings', kind: RowKind.Cpu },
  {
    label: 'metrics: group foreign tables',
    span: 'metrics.group-foreign-tables',
    kind: RowKind.Cpu,
  },
  {
    label: 'metrics: affinity distance',
    span: 'metrics.affinity',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool seed: roundtrip',
    span: 'pool.seed.roundtrip',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool seed: worker compute',
    span: 'pool.seed.worker-compute',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool seed: worker load (module + WASM)',
    span: 'pool.seed.worker-load',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool seed: transfer + worker startup',
    span: 'pool.seed.transfer',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool evaluate: roundtrip',
    span: 'pool.evaluate.roundtrip',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool evaluate: worker compute',
    span: 'pool.evaluate.worker-compute',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool evaluate: worker load',
    span: 'pool.evaluate.worker-load',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool evaluate: transfer (clone both ways)',
    span: 'pool.evaluate.transfer',
    kind: RowKind.Cpu,
  },
  {
    label: 'pool evaluate: main-side post',
    span: 'pool.evaluate.post',
    kind: RowKind.Cpu,
  },
]

export function renderProfileReport(profiles: FixtureProfile[]) {
  return [
    '# Optimizer profile',
    '',
    renderSummary(profiles),
    '',
    ...(profiles.length > 2 ? [renderScaling(profiles), ''] : []),
    ...profiles.flatMap((profile) => [renderFixture(profile), '']),
  ].join('\n')
}

function renderSummary(profiles: FixtureProfile[]) {
  const header =
    '| Fixture | Tables | Refs | Groups | Clusters | Scale | Seeds | Mode | Iter/start | Total s | Start s | Seeds s | Refine s | Cheap evals | Full evals | Refine evals | Hard | Crossings | Score | Peak RSS MB |'
  const rows = profiles.map((profile) => {
    const { spans } = profile.probe
    const { hard: metrics } = profile.metrics
    const hard =
      metrics.tableOverlaps +
      metrics.edgesThroughTables +
      metrics.sharedSegments +
      metrics.endpointsOffRow
    return `| ${[
      profile.fixture,
      profile.tables,
      profile.refs,
      profile.groups,
      profile.clusters,
      profile.options.iterationScale,
      profile.options.seedCount,
      profile.options.parallel ? 'workers' : 'inline',
      profile.stats.iterationsPerStart,
      seconds(profile.wallMs.parse + profile.wallMs.optimize),
      seconds(spans['start.total']?.ms ?? 0),
      seconds(spans['seeds.wall']?.ms ?? 0),
      seconds(spans['refine.wall']?.ms ?? 0),
      profile.stats.cheapEvaluations,
      profile.stats.fullEvaluations,
      profile.stats.refine.evaluations,
      hard,
      profile.metrics.soft.crossings,
      Math.round(profile.score),
      Math.round(profile.memory.maxRssMb),
    ].join(' | ')} |`
  })
  return [
    header,
    `|${header
      .split('|')
      .slice(1, -1)
      .map(() => ' --- ')
      .join('|')}|`,
    ...rows,
  ].join('\n')
}

function renderFixture(profile: FixtureProfile) {
  const { spans, counters } = profile.probe
  const routedRefs = counters['libavoid.routed-refs'] ?? 0
  const lines = phaseRows.flatMap((row) => {
    const entry = spans[row.span]
    if (entry === undefined) return []
    return [renderRow({ row, entry, refs: profile.refs, routedRefs })]
  })
  const counterLines = Object.entries(counters)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) =>
      name.endsWith('bytes')
        ? `- ${name}: ${(value / 1024 / 1024).toFixed(1)} MB`
        : `- ${name}: ${value}`,
    )

  return [
    `## ${profile.fixture}`,
    '',
    `${profile.tables} tables, ${profile.refs} refs, ${profile.groups} groups, ${profile.clusters} auto-clusters; scale ${profile.options.iterationScale}, ${profile.options.seedCount} seeds, ${profile.options.parallel ? 'worker pool' : 'inline'}, ${profile.stats.iterationsPerStart} iterations per start x ${profile.stats.starts.length} starts; refinement ${profile.stats.refine.passes} passes, ${profile.stats.refine.evaluations} evaluations. Total ${seconds(profile.wallMs.parse + profile.wallMs.optimize)} s, peak RSS ${Math.round(profile.memory.maxRssMb)} MB.`,
    '',
    `Quality: score ${Math.round(profile.score)}, hard ${JSON.stringify(profile.metrics.hard)}, crossings ${profile.metrics.soft.crossings}, bends ${profile.metrics.soft.bends}, length ${Math.round(profile.metrics.soft.length)}, ${Math.round(profile.metrics.soft.width)}x${Math.round(profile.metrics.soft.height)} px.`,
    '',
    'Wall rows are main-thread wall time; CPU rows are summed over all worker threads (with workers they exceed wall time).',
    '',
    '| Phase | Kind | Calls | Total ms | Mean ms | Max ms | us per ref |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...lines,
    '',
    ...counterLines,
  ].join('\n')
}

interface RenderRowInput {
  row: PhaseRow
  entry: ProbeEntry
  refs: number
  routedRefs: number
}

function renderRow({ row, entry, refs, routedRefs }: RenderRowInput) {
  const mean = entry.ms / Math.max(1, entry.calls)
  const perRefCalls =
    row.span === 'libavoid.layout' ? entry.calls * refs : routedRefs
  const perRef =
    row.perRef === true
      ? ((entry.ms * 1000) / Math.max(1, perRefCalls)).toFixed(1)
      : ''
  return `| ${row.label.replaceAll('  ', '&nbsp;&nbsp;')} | ${row.kind} | ${entry.calls} | ${Math.round(entry.ms)} | ${formatMean(mean)} | ${formatMean(entry.maxMs)} | ${perRef} |`
}

function formatMean(ms: number) {
  return ms < 1 ? ms.toFixed(3) : ms.toFixed(1)
}

function seconds(ms: number) {
  return (ms / 1000).toFixed(1)
}

interface ScalingRow {
  label: string
  getValue: (profile: FixtureProfile) => number | undefined
}

const scalingRows: ScalingRow[] = [
  {
    label: 'total wall s',
    getValue: (profile) =>
      (profile.wallMs.parse + profile.wallMs.optimize) / 1000,
  },
  {
    label: 'seed jobs wall s',
    getValue: (profile) => getSpanTotal({ profile, span: 'seeds.wall' }) / 1000,
  },
  {
    label: 'refinement wall s',
    getValue: (profile) =>
      getSpanTotal({ profile, span: 'refine.wall' }) / 1000,
  },
  {
    label: 'cheap eval mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'cheap.eval' }),
  },
  {
    label: '  realize mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'cheap.realize' }),
  },
  {
    label: '  Manhattan mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'cheap.route' }),
  },
  {
    label: '  metrics mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'cheap.metrics-and-score' }),
  },
  {
    label: 'edges through tables mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'metrics.edges-through-tables' }),
  },
  {
    label: 'shared segments mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'metrics.shared-segments' }),
  },
  {
    label: 'crossings mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'metrics.crossings' }),
  },
  {
    label: 'affinity mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'metrics.affinity' }),
  },
  {
    label: 'table overlaps mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'metrics.table-overlaps' }),
  },
  {
    label: 'full eval mean ms',
    getValue: (profile) => getSpanMean({ profile, span: 'full.eval' }),
  },
  {
    label: 'libavoid router run mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'libavoid.route-once' }),
  },
  {
    label: '  processTransaction mean ms',
    getValue: (profile) =>
      getSpanMean({ profile, span: 'libavoid.process-transaction' }),
  },
  {
    label: 'nudged pass share',
    getValue: (profile) =>
      (profile.probe.spans['libavoid.nudged-pass']?.calls ?? 0) /
      Math.max(1, profile.probe.spans['libavoid.layout']?.calls ?? 0),
  },
  {
    label: 'full evaluations',
    getValue: (profile) => profile.stats.fullEvaluations,
  },
  {
    label: 'refine evaluations',
    getValue: (profile) => profile.stats.refine.evaluations,
  },
  { label: 'peak RSS MB', getValue: (profile) => profile.memory.maxRssMb },
]

function renderScaling(profiles: FixtureProfile[]) {
  const header = `| Measure | ${profiles.map((profile) => `${profile.fixture} (${profile.tables}t/${profile.refs}r, scale ${profile.options.iterationScale})`).join(' | ')} | exponent vs tables | exponent vs refs |`
  const rows = scalingRows.map((row) => {
    const values = profiles.map((profile) => row.getValue(profile))
    const fit = (getSize: (profile: FixtureProfile) => number) =>
      formatExponent(
        getLogSlope(
          profiles.flatMap((profile, index) => {
            const value = values[index]
            return value === undefined
              ? []
              : [{ x: getSize(profile), y: value }]
          }),
        ),
      )
    return `| ${row.label.replaceAll('  ', '&nbsp;&nbsp;')} | ${values.map((value) => (value === undefined ? '' : formatMean(value))).join(' | ')} | ${fit((profile) => profile.tables)} | ${fit((profile) => profile.refs)} |`
  })
  return [
    '## Scaling',
    '',
    'Exponent: least-squares slope of log(value) against log(tables) or log(refs) over these fixtures; 1 is linear, 2 quadratic.',
    '',
    header,
    `|${header
      .split('|')
      .slice(1, -1)
      .map((_, index) => (index === 0 ? ' --- ' : ' ---: '))
      .join('|')}|`,
    ...rows,
  ].join('\n')
}

interface GetSpanInput {
  profile: FixtureProfile
  span: string
}

function getSpanTotal({ profile, span }: GetSpanInput) {
  return profile.probe.spans[span]?.ms ?? 0
}

function getSpanMean({ profile, span }: GetSpanInput) {
  const entry = profile.probe.spans[span]
  return entry === undefined ? undefined : entry.ms / Math.max(1, entry.calls)
}

interface SizedValue {
  x: number
  y: number
}

function getLogSlope(points: SizedValue[]) {
  const logs = points
    .filter(({ x, y }) => (x > 0 ? y > 0 : false))
    .map(({ x, y }) => ({ x: Math.log(x), y: Math.log(y) }))
  if (logs.length < 2) return undefined
  const meanX = logs.reduce((sum, { x }) => sum + x, 0) / logs.length
  const meanY = logs.reduce((sum, { y }) => sum + y, 0) / logs.length
  const covariance = logs.reduce(
    (sum, { x, y }) => sum + (x - meanX) * (y - meanY),
    0,
  )
  const variance = logs.reduce((sum, { x }) => sum + (x - meanX) ** 2, 0)
  return variance === 0 ? undefined : covariance / variance
}

function formatExponent(slope: number | undefined) {
  return slope === undefined ? '' : slope.toFixed(2)
}
