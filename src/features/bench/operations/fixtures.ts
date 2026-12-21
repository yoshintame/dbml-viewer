import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

import {
  type Fixture,
  FixtureVisibility,
} from '#src/features/bench/model/model'
import { parseDbml, type Schema } from '#src/features/schema/index'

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

interface FindFixtureInput {
  root: string
  name: string
}

export async function findFixture({ root, name }: FindFixtureInput) {
  const fixture = (await findFixtures(root)).find(
    (candidate) => candidate.name === name,
  )
  if (fixture === undefined) throw new Error(`Unknown fixture ${name}`)
  return fixture
}

export async function loadFixtureSchema(input: FindFixtureInput) {
  return readFixtureSchema(await findFixture(input))
}

export async function readFixtureSchema(fixture: Fixture): Promise<Schema> {
  return parseDbml({
    name: fixture.name,
    source: await Bun.file(fixture.dbmlPath).text(),
  })
}
