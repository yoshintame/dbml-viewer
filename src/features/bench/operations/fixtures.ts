import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

import {
  type Fixture,
  FixtureVisibility,
} from '#src/features/bench/model/model'

export async function findFixtures(root: string): Promise<Fixture[]> {
  const fixtures: Fixture[] = []
  for (const visibility of [
    FixtureVisibility.Private,
    FixtureVisibility.Public,
  ]) {
    const directory = join(root, visibility)
    const entries = await readdir(directory).catch(() => [])
    for (const entry of entries
      .filter((file) => file.endsWith('.dbml'))
      .toSorted()) {
      const name = basename(entry, '.dbml')
      const dbdiagramPath = join(directory, `${name}.dbdiagram`)
      fixtures.push({
        name,
        visibility,
        dbmlPath: join(directory, entry),
        dbdiagramPath: (await Bun.file(dbdiagramPath).exists())
          ? dbdiagramPath
          : undefined,
      })
    }
  }
  return fixtures
}
