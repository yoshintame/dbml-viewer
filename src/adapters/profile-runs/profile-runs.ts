import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { FixtureProfile, ProfileRun } from '#src/features/profile/index'
import type { ProfileRuns } from '#src/ports'

interface CreateProfileRunsInput {
  outDir: string
  childEntryUrl: URL
}

export function createProfileRuns({
  outDir,
  childEntryUrl,
}: CreateProfileRunsInput) {
  const cpuDir = join(outDir, 'cpu')

  return {
    runChild: ({ run, options, cpuProfile }) => {
      const profilerFlags = cpuProfile
        ? [
            '--cpu-prof',
            `--cpu-prof-dir=${cpuDir}`,
            `--cpu-prof-name=${getCpuProfileName(run)}`,
          ]
        : []
      const child = Bun.spawn(
        [
          process.execPath,
          ...profilerFlags,
          fileURLToPath(childEntryUrl),
          'child',
          run.name,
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
    },
    readProfile: (run) => readProfileFile(join(outDir, getProfileFile(run))),
    writeProfile: async ({ run, profile }) => {
      await Bun.write(
        join(outDir, getProfileFile(run)),
        `${JSON.stringify(profile, null, 2)}\n`,
      )
    },
    readProfiles: async (tag) => {
      const suffix = `.${tag}.json`
      const files = (await readdir(outDir).catch(() => [])).filter((file) =>
        file.endsWith(suffix),
      )
      const profiles: FixtureProfile[] = []
      for (const file of files)
        profiles.push(await readProfileFile(join(outDir, file)))
      return profiles.toSorted((a, b) => a.tables - b.tables)
    },
    readCpuProfile: (run) =>
      Bun.file(join(cpuDir, getCpuProfileName(run))).text(),
    writeCpuSummary: async ({ run, summary }) => {
      await Bun.write(
        join(outDir, `cpu.${run.name}.${run.tag}.md`),
        `${summary}\n`,
      )
    },
    writeReport: async ({ name, report }) => {
      const path = join(outDir, `${name}.md`)
      await Bun.write(path, `${report}\n`)
      return path
    },
  } satisfies ProfileRuns
}

function getProfileFile({ name, tag }: ProfileRun) {
  return `${name}.${tag}.json`
}

function getCpuProfileName({ name, tag }: ProfileRun) {
  return `${name}.${tag}.cpuprofile`
}

async function readProfileFile(path: string) {
  return (await Bun.file(path).json()) as FixtureProfile
}
