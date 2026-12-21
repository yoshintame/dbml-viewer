import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { match } from 'ts-pattern'

import { findFixture, loadFixtureSchema } from '#src/features/bench/index'
import {
  defaultOptimizerTuning,
  type LayoutFileDeps,
  layoutSchema,
  parseRefinePasses,
  readDiagramPositions,
} from '#src/features/layout/index'
import {
  estimateHierarchical,
  getRunTag,
  profileFixture,
  type ProfileOptions,
  renderHierarchicalEstimate,
  renderIncrementalReport,
  reportProfiles,
  runIncremental,
  runProfiles,
} from '#src/features/profile/index'
import { saveSvg } from '#src/features/render/index'
import type { ProfileRuns } from '#src/ports'
import { tryParseArgs } from '#src/shared/args/index'

import type { RouterSpikes } from './spikes/router-spikes'

const usage = `Usage:
  bun run profile [fixture...] [--scale 1] [--seeds 5] [--seed 1] [--inline] [--flat] [--refine-passes 3] [--final-nudge | --no-final-nudge] [--refine-prefilter 5] [--cpu-prof] [--out out/profile]
  bun run profile report [tag...] [--scale 1] [--seeds 5] [--inline] [--flat] [--out out/profile]
  bun run profile incremental <fixture> [--base layout.json] [--scale 1] [--refine-passes 3] [--skip-prev: greedy insertion only, no --prev or fresh re-layout]
  bun run profile scene <fixture> --base layout.json [--repeat 20]
  bun run profile router-options <fixture> --base layout.json [--repeat 20]
  bun run profile router-session <fixture> --base layout.json [--repeat 20]
  bun run profile hierarchical <fixture> [--seeds 1] [--seed 1]`

export interface ProfileCliDeps extends LayoutFileDeps {
  routerSpikes: RouterSpikes
}

interface RunProfileCommandInput {
  argv: string[]
  loadDeps: () => Promise<ProfileCliDeps>
  openProfileRuns: (outDir: string) => ProfileRuns
  fixturesRoot: string
  defaultOutDir: string
  cwd: string
}

export async function runProfileCommand({
  argv,
  loadDeps,
  openProfileRuns,
  fixturesRoot,
  defaultOutDir,
  cwd,
}: RunProfileCommandInput) {
  const parsed = tryParseArgs(() => parseProfileArgs(argv))
  if (parsed.kind === 'invalid') {
    console.error(`${parsed.message}\n\n${usage}`)
    return 2
  }
  const { values, positionals } = parsed.args
  if (values.help) {
    console.log(usage)
    return 0
  }
  const outDir =
    values.out === undefined ? defaultOutDir : resolve(cwd, values.out)
  const [command, ...rest] = positionals
  const refinePasses = parseRefinePasses(values['refine-passes'])
  const refinePrefilter = parseRefinePasses(values['refine-prefilter'])
  if (refinePasses === undefined || refinePrefilter === undefined) {
    console.error(usage)
    return 2
  }
  const options: ProfileOptions = {
    seed: Number(values.seed),
    iterationScale: Number(values.scale),
    seedCount: Number(values.seeds),
    parallel: values['cpu-prof'] ? false : !values.inline,
    autoClusters: !values.flat,
    refinePasses,
    tuning: { finalNudgeOnly: values['final-nudge'], refinePrefilter },
  }
  const tag = getRunTag(options)
  const runs = openProfileRuns(outDir)
  await mkdir(outDir, { recursive: true })

  return match(command)
    .with('child', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const fixture = await findFixture({ root: fixturesRoot, name })
      const profile = await profileFixture(await loadDeps(), {
        name,
        dbmlPath: fixture.dbmlPath,
        options,
        layoutPath: join(outDir, `${name}.${tag}.layout.json`),
      })
      await runs.writeProfile({ run: { name, tag }, profile })
      return 0
    })
    .with('incremental', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const schema = await loadFixtureSchema({ root: fixturesRoot, name })
      const deps = await loadDeps()
      const base =
        values.base === undefined
          ? (await layoutSchema(deps, { schema, seed: options.seed })).positions
          : await readDiagramPositions(deps, values.base)
      const report = await runIncremental(deps, {
        schema,
        base,
        seed: options.seed,
        iterationScale: options.iterationScale,
        refinePasses: options.refinePasses,
        withRelayouts: !values['skip-prev'],
      })
      const reportPath = await runs.writeReport({
        name: `incremental.${name}`,
        report: renderIncrementalReport(report),
      })
      console.log({ written: reportPath })
      return 0
    })
    .with('scene', async () => {
      const [name] = rest
      if (name === undefined || values.base === undefined) return 2
      const schema = await loadFixtureSchema({ root: fixturesRoot, name })
      const deps = await loadDeps()
      const { routerSpikes } = deps
      const scene = routerSpikes.getRoutingScene({
        schema,
        positions: await readDiagramPositions(deps, values.base),
      })
      const scenePath = join(outDir, `scene.${name}.txt`)
      await Bun.write(scenePath, routerSpikes.serializeRoutingScene(scene))
      const reportPath = await runs.writeReport({
        name: `scene.${name}`,
        report: await routerSpikes.compareRouting({
          name,
          scene,
          scenePath,
          repeat: Number(values.repeat),
        }),
      })
      console.log({ written: reportPath })
      return 0
    })
    .with('router-options', 'router-session', async (subcommand) => {
      const [name] = rest
      if (name === undefined || values.base === undefined) return 2
      const schema = await loadFixtureSchema({ root: fixturesRoot, name })
      const deps = await loadDeps()
      const positions = await readDiagramPositions(deps, values.base)
      const input = { name, schema, positions }
      const report =
        subcommand === 'router-options'
          ? deps.routerSpikes.auditRouterOptions({
              ...input,
              repeat: Number(values.repeat),
            })
          : deps.routerSpikes.measureRouterSession({
              ...input,
              trials: Number(values.repeat),
            })
      const reportPath = await runs.writeReport({
        name: `${subcommand}.${name}`,
        report,
      })
      console.log({ written: reportPath })
      return 0
    })
    .with('hierarchical', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const schema = await loadFixtureSchema({ root: fixturesRoot, name })
      const deps = await loadDeps()
      const estimate = await estimateHierarchical(deps, {
        schema,
        seed: options.seed,
        seedCount: options.seedCount,
      })
      const reportPath = await runs.writeReport({
        name: `hierarchical.${name}`,
        report: renderHierarchicalEstimate(name, estimate),
      })
      await saveSvg(deps, {
        path: join(outDir, `hierarchical.${name}.layout.svg`),
        schema: estimate.schema,
        positions: estimate.positions,
        edges: estimate.edges,
      })
      console.log({ written: reportPath })
      return 0
    })
    .with('report', async () => {
      const { reportPath, fixtures } = await reportProfiles(
        { runs },
        rest.length === 0 ? [tag] : rest,
      )
      console.log({ written: reportPath, fixtures })
      return 0
    })
    .otherwise(async () => {
      const outcome = await runProfiles(
        { runs },
        {
          names: command === undefined ? ['sakila'] : [command, ...rest],
          options,
          cpuProfile: values['cpu-prof'],
        },
      )
      return match(outcome)
        .with({ kind: 'failed' }, ({ exitCode }) => exitCode)
        .with({ kind: 'written' }, ({ reportPath }) => {
          console.log({ written: reportPath })
          return 0
        })
        .exhaustive()
    })
}

function parseProfileArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    allowNegative: true,
    options: {
      scale: { type: 'string', default: '1' },
      seeds: { type: 'string', default: '5' },
      seed: { type: 'string', default: '1' },
      inline: { type: 'boolean', default: false },
      flat: { type: 'boolean', default: false },
      'cpu-prof': { type: 'boolean', default: false },
      out: { type: 'string' },
      help: { type: 'boolean', default: false },
      base: { type: 'string' },
      'skip-prev': { type: 'boolean', default: false },
      repeat: { type: 'string', default: '20' },
      'refine-passes': { type: 'string', default: '3' },
      'final-nudge': {
        type: 'boolean',
        default: defaultOptimizerTuning.finalNudgeOnly,
      },
      'refine-prefilter': {
        type: 'string',
        default: String(defaultOptimizerTuning.refinePrefilter),
      },
    },
  })
}
