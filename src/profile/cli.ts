import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { match } from 'ts-pattern'

import { findFixtures } from '#src/bench/index'
import { loadAvoid } from '#src/routing/index'

import { renderCpuSummary, summarizeCpuProfile } from './cpu'
import { renderProfileReport } from './report'
import { type FixtureProfile, profileFixture, type ProfileOptions } from './run'

const usage = `Usage:
  bun run profile [fixture...] [--scale 1] [--seeds 5] [--seed 1] [--inline] [--flat] [--cpu-prof] [--out out/profile]`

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
    options: {
      scale: { type: 'string', default: '1' },
      seeds: { type: 'string', default: '5' },
      seed: { type: 'string', default: '1' },
      inline: { type: 'boolean', default: false },
      flat: { type: 'boolean', default: false },
      'cpu-prof': { type: 'boolean', default: false },
      out: { type: 'string', default: 'out/profile' },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help) {
    console.log(usage)
    return 0
  }
  const [command, ...rest] = positionals
  const options: ProfileOptions = {
    seed: Number(values.seed),
    iterationScale: Number(values.scale),
    seedCount: Number(values.seeds),
    parallel: values['cpu-prof'] ? false : !values.inline,
    autoClusters: !values.flat,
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
}: ProfileOptions) {
  return [
    `s${iterationScale}`,
    `k${seedCount}`,
    parallel ? 'workers' : 'inline',
    ...(autoClusters ? [] : ['flat']),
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
