import {
  renderCpuSummary,
  summarizeCpuProfile,
} from '#src/features/profile/model/cpu'
import {
  type FixtureProfile,
  getRunTag,
  type ProfileOptions,
} from '#src/features/profile/model/fixture-profile'
import { renderProfileReport } from '#src/features/profile/model/report'
import type { ProfileRuns } from '#src/ports'

interface RunProfilesInput {
  names: string[]
  options: ProfileOptions
  cpuProfile: boolean
}

export type RunProfilesOutcome =
  | { kind: 'failed'; exitCode: number }
  | { kind: 'written'; reportPath: string }

export async function runProfiles(
  { runs }: { runs: ProfileRuns },
  { names, options, cpuProfile }: RunProfilesInput,
): Promise<RunProfilesOutcome> {
  const tag = getRunTag(options)
  const profiles: FixtureProfile[] = []

  for (const name of names) {
    console.log({ fixture: name, tag })
    const run = { name, tag }
    const exitCode = await runs.runChild({ run, options, cpuProfile })
    if (exitCode !== 0) return { kind: 'failed', exitCode }
    profiles.push(await runs.readProfile(run))
    if (cpuProfile) {
      const summary = summarizeCpuProfile({
        source: await runs.readCpuProfile(run),
        limit: 30,
      })
      await runs.writeCpuSummary({
        run,
        summary: renderCpuSummary({ title: `${name} (${tag})`, summary }),
      })
    }
  }

  const reportPath = await runs.writeReport({
    name: `report.${tag}`,
    report: renderProfileReport(profiles),
  })
  return { kind: 'written', reportPath }
}

export async function reportProfiles(
  { runs }: { runs: ProfileRuns },
  tags: string[],
) {
  const profiles = (
    await Promise.all(tags.map((tag) => runs.readProfiles(tag)))
  )
    .flat()
    .toSorted((a, b) => a.tables - b.tables)
  const reportPath = await runs.writeReport({
    name: `report.${tags.join('+')}`,
    report: renderProfileReport(profiles),
  })
  return { reportPath, fixtures: profiles.length }
}
