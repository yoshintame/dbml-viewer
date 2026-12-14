import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { match } from 'ts-pattern'

import { findFixtures } from '#src/bench/index'
import { getPositionsFromLayoutFile, parseLayoutFile } from '#src/layout/index'
import {
  defaultOptimizerTuning,
  optimizeLayout,
  parseRefinePasses,
} from '#src/optimizer/index'
import { renderSvg } from '#src/render/index'
import { loadAvoid } from '#src/routing/index'
import { parseDbml } from '#src/schema/index'

import { renderCpuSummary, summarizeCpuProfile } from './cpu'
import {
  estimateHierarchical,
  renderHierarchicalEstimate,
} from './hierarchical'
import { renderIncrementalReport, runIncremental } from './incremental'
import { renderProfileReport } from './report'
import { auditRouterOptions, measureRouterSession } from './router-spike'
import { compareRouting } from './routing-comparison'
import { type FixtureProfile, profileFixture, type ProfileOptions } from './run'
import { getRoutingScene, serializeRoutingScene } from './scene'

const usage = `Usage:
  bun run profile [fixture...] [--scale 1] [--seeds 5] [--seed 1] [--inline] [--flat] [--refine-passes 3] [--final-nudge | --no-final-nudge] [--refine-prefilter 5] [--cpu-prof] [--out out/profile]
  bun run profile report [tag...] [--scale 1] [--seeds 5] [--inline] [--flat] [--out out/profile]
  bun run profile incremental <fixture> [--base layout.json] [--scale 1] [--refine-passes 3] [--skip-prev: greedy insertion only, no --prev or fresh re-layout]
  bun run profile scene <fixture> --base layout.json [--repeat 20]
  bun run profile router-options <fixture> --base layout.json [--repeat 20]
  bun run profile router-session <fixture> --base layout.json [--repeat 20]
  bun run profile hierarchical <fixture> [--seeds 1] [--seed 1]`

if (import.meta.main) {
  const exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error)
    return 1
  })
  process.exit(exitCode)
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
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
      out: { type: 'string', default: 'out/profile' },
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
  if (values.help) {
    console.log(usage)
    return 0
  }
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
  await mkdir(values.out, { recursive: true })

  return match(command)
    .with('child', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const fixture = await findFixture(name)
      const profile = await profileFixture({
        name,
        dbmlPath: fixture.dbmlPath,
        avoid: await loadAvoid(),
        options,
        layoutPath: join(values.out, `${name}.${tag}.layout.json`),
      })
      await Bun.write(
        join(values.out, `${name}.${tag}.json`),
        `${JSON.stringify(profile, null, 2)}\n`,
      )
      return 0
    })
    .with('incremental', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const fixture = await findFixture(name)
      const avoid = await loadAvoid()
      const schema = parseDbml({
        name,
        source: await Bun.file(fixture.dbmlPath).text(),
      })
      const base =
        values.base === undefined
          ? (await optimizeLayout({ schema, avoid, seed: options.seed }))
              .positions
          : getPositionsFromLayoutFile(
              parseLayoutFile(await Bun.file(values.base).text()),
            )
      const report = await runIncremental({
        schema,
        base,
        avoid,
        seed: options.seed,
        iterationScale: options.iterationScale,
        refinePasses: options.refinePasses,
        withRelayouts: !values['skip-prev'],
      })
      const reportPath = join(values.out, `incremental.${name}.md`)
      await Bun.write(reportPath, `${renderIncrementalReport(report)}\n`)
      console.log({ written: reportPath })
      return 0
    })
    .with('scene', async () => {
      const [name] = rest
      if (name === undefined || values.base === undefined) return 2
      const fixture = await findFixture(name)
      const schema = parseDbml({
        name,
        source: await Bun.file(fixture.dbmlPath).text(),
      })
      const scene = getRoutingScene({
        schema,
        positions: getPositionsFromLayoutFile(
          parseLayoutFile(await Bun.file(values.base).text()),
        ),
      })
      const scenePath = join(values.out, `scene.${name}.txt`)
      await Bun.write(scenePath, serializeRoutingScene(scene))
      const reportPath = join(values.out, `scene.${name}.md`)
      await Bun.write(
        reportPath,
        `${await compareRouting({
          name,
          scene,
          scenePath,
          avoid: await loadAvoid(),
          repeat: Number(values.repeat),
        })}\n`,
      )
      console.log({ written: reportPath })
      return 0
    })
    .with('router-options', 'router-session', async (subcommand) => {
      const [name] = rest
      if (name === undefined || values.base === undefined) return 2
      const fixture = await findFixture(name)
      const schema = parseDbml({
        name,
        source: await Bun.file(fixture.dbmlPath).text(),
      })
      const positions = getPositionsFromLayoutFile(
        parseLayoutFile(await Bun.file(values.base).text()),
      )
      const input = {
        name,
        avoid: await loadAvoid(),
        schema,
        positions,
      }
      const report =
        subcommand === 'router-options'
          ? auditRouterOptions({ ...input, repeat: Number(values.repeat) })
          : measureRouterSession({ ...input, trials: Number(values.repeat) })
      const reportPath = join(values.out, `${subcommand}.${name}.md`)
      await Bun.write(reportPath, `${report}\n`)
      console.log({ written: reportPath })
      return 0
    })
    .with('hierarchical', async () => {
      const [name] = rest
      if (name === undefined) return 2
      const fixture = await findFixture(name)
      const schema = parseDbml({
        name,
        source: await Bun.file(fixture.dbmlPath).text(),
      })
      const estimate = await estimateHierarchical({
        schema,
        avoid: await loadAvoid(),
        seed: options.seed,
        seedCount: options.seedCount,
      })
      const reportPath = join(values.out, `hierarchical.${name}.md`)
      await Bun.write(
        reportPath,
        `${renderHierarchicalEstimate(name, estimate)}\n`,
      )
      await Bun.write(
        join(values.out, `hierarchical.${name}.layout.svg`),
        renderSvg({
          schema: estimate.schema,
          positions: estimate.positions,
          edges: estimate.edges,
        }),
      )
      console.log({ written: reportPath })
      return 0
    })
    .with('report', async () => {
      const tags = rest.length === 0 ? [tag] : rest
      const profiles = (
        await Promise.all(
          tags.map((item) => readProfiles({ outDir: values.out, tag: item })),
        )
      )
        .flat()
        .toSorted((a, b) => a.tables - b.tables)
      const reportPath = join(values.out, `report.${tags.join('+')}.md`)
      await Bun.write(reportPath, `${renderProfileReport(profiles)}\n`)
      console.log({ written: reportPath, fixtures: profiles.length })
      return 0
    })
    .otherwise(async () => {
      const names = command === undefined ? ['sakila'] : [command, ...rest]
      const profiles: FixtureProfile[] = []
      for (const name of names) {
        console.log({ fixture: name, tag })
        const exitCode = await runChild({
          name,
          options,
          cpuProfile: values['cpu-prof'],
          outDir: values.out,
          tag,
        })
        if (exitCode !== 0) return exitCode
        const profile = (await Bun.file(
          join(values.out, `${name}.${tag}.json`),
        ).json()) as FixtureProfile
        profiles.push(profile)
        if (values['cpu-prof'])
          await writeCpuSummary({ name, outDir: values.out, tag })
      }
      const reportPath = join(values.out, `report.${tag}.md`)
      await Bun.write(reportPath, `${renderProfileReport(profiles)}\n`)
      console.log({ written: reportPath })
      return 0
    })
}

function getRunTag({
  iterationScale,
  seedCount,
  parallel,
  autoClusters,
  refinePasses,
  tuning,
}: ProfileOptions) {
  return [
    `s${iterationScale}`,
    `k${seedCount}`,
    parallel ? 'workers' : 'inline',
    ...(autoClusters ? [] : ['flat']),
    ...(refinePasses === 3 ? [] : [`r${refinePasses}`]),
    ...(tuning.finalNudgeOnly === defaultOptimizerTuning.finalNudgeOnly
      ? []
      : [tuning.finalNudgeOnly ? 'fn' : 'no-fn']),
    ...(tuning.refinePrefilter === defaultOptimizerTuning.refinePrefilter
      ? []
      : [`pf${tuning.refinePrefilter}`]),
  ].join('-')
}

async function findFixture(name: string) {
  const fixture = (await findFixtures('fixtures')).find(
    (candidate) => candidate.name === name,
  )
  if (fixture === undefined) throw new Error(`Unknown fixture ${name}`)
  return fixture
}

interface RunChildInput {
  name: string
  options: ProfileOptions
  cpuProfile: boolean
  outDir: string
  tag: string
}

async function runChild({
  name,
  options,
  cpuProfile,
  outDir,
  tag,
}: RunChildInput) {
  const profilerFlags = cpuProfile
    ? [
        '--cpu-prof',
        `--cpu-prof-dir=${join(outDir, 'cpu')}`,
        `--cpu-prof-name=${name}.${tag}.cpuprofile`,
      ]
    : []
  const child = Bun.spawn(
    [
      process.execPath,
      ...profilerFlags,
      'src/profile/cli.ts',
      'child',
      name,
      `--scale=${options.iterationScale}`,
      `--seeds=${options.seedCount}`,
      `--seed=${options.seed}`,
      `--out=${outDir}`,
      ...(options.parallel ? [] : ['--inline']),
      ...(options.autoClusters ? [] : ['--flat']),
      `--refine-passes=${options.refinePasses}`,
      options.tuning.finalNudgeOnly ? '--final-nudge' : '--no-final-nudge',
      `--refine-prefilter=${options.tuning.refinePrefilter}`,
    ],
    { stdout: 'inherit', stderr: 'inherit' },
  )
  return child.exited
}

interface WriteCpuSummaryInput {
  name: string
  outDir: string
  tag: string
}

async function writeCpuSummary({ name, outDir, tag }: WriteCpuSummaryInput) {
  const source = await Bun.file(
    join(outDir, 'cpu', `${name}.${tag}.cpuprofile`),
  ).text()
  const summary = summarizeCpuProfile({ source, limit: 30 })
  await Bun.write(
    join(outDir, `cpu.${name}.${tag}.md`),
    `${renderCpuSummary({ title: `${name} (${tag})`, summary })}\n`,
  )
}

interface ReadProfilesInput {
  outDir: string
  tag: string
}

async function readProfiles({ outDir, tag }: ReadProfilesInput) {
  const suffix = `.${tag}.json`
  const files = (await readdir(outDir)).filter((file) => file.endsWith(suffix))
  const profiles: FixtureProfile[] = []
  for (const file of files)
    profiles.push((await Bun.file(join(outDir, file)).json()) as FixtureProfile)
  return profiles.toSorted((a, b) => a.tables - b.tables)
}
