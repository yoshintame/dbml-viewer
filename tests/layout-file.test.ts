import { afterAll, describe, expect, test } from 'bun:test'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createFsDiagramStore } from '#src/adapters/fs/index'
import {
  getLayoutFilePath,
  layoutDbmlFile,
  LayoutStart,
  parseSavedLayout,
  resolveSchemaPath,
  type SavedLayout,
  toSavedLayout,
} from '#src/features/layout/index'
import { parseDbml } from '#src/features/schema/index'

import { loadTestDeps } from './deps'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'layout-file-')))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeDir(name: string) {
  const dir = join(root, name)
  mkdirSync(dir)
  return dir
}

async function readSaved(path: string): Promise<SavedLayout> {
  const read = parseSavedLayout(await Bun.file(path).text())
  if (read.kind !== 'found') throw new Error(`No layout file at ${path}`)
  return read.layout
}

describe('layout file next to the schema', () => {
  test('lays sakila out once, patches an added table and ignores a note', async () => {
    const schemaPath = resolveSchemaPath({ cwd: root, path: 'sakila.dbml' })
    const layoutPath = join(root, 'sakila.layout.json')
    const source = await Bun.file('fixtures/public/sakila.dbml').text()
    await Bun.write(schemaPath, source)
    const deps = { ...(await loadTestDeps()), store: createFsDiagramStore() }
    const run = async () => {
      const report = await layoutDbmlFile(deps, {
        schemaPath,
        cacheDir: undefined,
        seed: 1,
        relayout: false,
      })
      expect(report.layoutPath).toBe(layoutPath)
      return report.outcome
    }

    expect(await run()).toMatchObject({
      kind: 'laid-out',
      start: LayoutStart.NoLayoutFile,
    })
    const before = await readSaved(layoutPath)

    await Bun.write(
      schemaPath,
      `${source}\nTable film_review {\n  review_id int [pk]\n  film_id "smallint unsigned" [ref: > film.film_id]\n  body text\n}\n`,
    )
    const patched = await run()
    expect(patched.kind).toBe('patched')
    const after = await readSaved(layoutPath)
    for (const [tableId, { x, y }] of before.tables)
      expect({
        tableId,
        x: after.tables.get(tableId)?.x,
        y: after.tables.get(tableId)?.y,
      }).toStrictEqual({ tableId, x, y })
    expect(after.tables.get('film_review')).toBeDefined()

    const written = await Bun.file(layoutPath).text()
    await Bun.write(
      schemaPath,
      (await Bun.file(schemaPath).text()).replace(
        'Table film_review {',
        "Table film_review {\n  Note: 'Reviews written by customers'",
      ),
    )
    expect((await run()).kind).toBe('unchanged')
    expect(await Bun.file(layoutPath).text()).toBe(written)
  }, 120_000)

  test('the cache path is stable per absolute schema path and outside the schema folder', () => {
    const cacheDir = join(root, 'cache')
    const getPath = (cwd: string, path: string) =>
      getLayoutFilePath({
        schemaPath: resolveSchemaPath({ cwd, path }),
        cacheDir,
      })
    const first = getPath('/a', 'schema.dbml')

    expect(first).toBe(getPath('/', 'a/schema.dbml'))
    expect(first).toBe(getPath('/b', '../a/./schema.dbml'))
    expect(first).not.toBe(getPath('/b', 'schema.dbml'))
    expect(first.startsWith(`${cacheDir}/`)).toBe(true)
    expect(first.endsWith('.layout.json')).toBe(true)
    expect(
      getLayoutFilePath({
        schemaPath: resolveSchemaPath({ cwd: '/a', path: 'schema.dbml' }),
        cacheDir: undefined,
      }),
    ).toBe('/a/schema.layout.json')
  })
})

describe('layout file on disk', () => {
  const store = createFsDiagramStore()
  const schema = parseDbml({
    name: 'tiny',
    source:
      'Table a {\n  id int [pk]\n}\nTable b {\n  id int [pk]\n  a_id int [ref: > a.id]\n}\n',
  })
  const layout = toSavedLayout({
    schema,
    positions: new Map([
      ['a', { x: 0, y: 0 }],
      ['b', { x: 400, y: 0 }],
    ]),
    seed: 1,
  })

  test('writes atomically: the content is replaced and no temp file stays behind', async () => {
    const dir = makeDir('atomic')
    const path = join(dir, 'tiny.layout.json')
    await Bun.write(path, 'old content')

    expect(await store.writeSavedLayout({ path, layout })).toStrictEqual({
      kind: 'written',
    })
    expect(readdirSync(dir)).toStrictEqual(['tiny.layout.json'])
    expect(await store.readSavedLayout(path)).toStrictEqual({
      kind: 'found',
      layout,
    })
  })

  test('creates a missing cache directory', async () => {
    const path = join(root, 'cache-dir', 'nested', 'tiny.layout.json')

    expect((await store.writeSavedLayout({ path, layout })).kind).toBe(
      'written',
    )
    expect(readdirSync(join(root, 'cache-dir', 'nested'))).toStrictEqual([
      'tiny.layout.json',
    ])
  })

  test('refuses a symlinked layout path and leaves its target untouched', async () => {
    const dir = makeDir('symlink')
    const target = join(dir, 'notes.txt')
    const path = join(dir, 'tiny.layout.json')
    await Bun.write(target, 'user notes')
    symlinkSync(target, path)

    expect(await store.readSavedLayout(path)).toStrictEqual({
      kind: 'unsafe',
      reason: 'is a symbolic link',
    })
    expect((await store.writeSavedLayout({ path, layout })).kind).toBe('unsafe')
    expect(await Bun.file(target).text()).toBe('user notes')
    expect(readdirSync(dir).toSorted()).toStrictEqual([
      'notes.txt',
      'tiny.layout.json',
    ])
  })

  test('refuses a dangling symlink and a directory without creating anything', async () => {
    const dir = makeDir('dangling')
    const target = join(dir, 'missing.json')
    const path = join(dir, 'tiny.layout.json')
    symlinkSync(target, path)
    const folder = join(dir, 'folder.layout.json')
    mkdirSync(folder)

    expect((await store.readSavedLayout(path)).kind).toBe('unsafe')
    expect((await store.writeSavedLayout({ path, layout })).kind).toBe('unsafe')
    expect(await Bun.file(target).exists()).toBe(false)
    expect(await store.readSavedLayout(folder)).toStrictEqual({
      kind: 'unsafe',
      reason: 'is not a regular file',
    })
    expect(readdirSync(dir).toSorted()).toStrictEqual([
      'folder.layout.json',
      'tiny.layout.json',
    ])
  })

  test('the layout operation reports a symlinked layout path, even with --relayout', async () => {
    const dir = makeDir('operation')
    const schemaPath = resolveSchemaPath({ cwd: dir, path: 'tiny.dbml' })
    const layoutPath = join(dir, 'tiny.layout.json')
    const target = join(dir, 'notes.txt')
    await Bun.write(schemaPath, 'Table a {\n  id int [pk]\n}\n')
    await Bun.write(target, 'user notes')
    symlinkSync(target, layoutPath)
    const deps = { ...(await loadTestDeps()), store }

    for (const relayout of [false, true])
      expect(
        await layoutDbmlFile(deps, {
          schemaPath,
          cacheDir: undefined,
          seed: 1,
          relayout,
        }),
      ).toStrictEqual({
        layoutPath,
        outcome: { kind: 'unsafe-layout-path', reason: 'is a symbolic link' },
      })
    expect(await Bun.file(target).text()).toBe('user notes')
  })
})

describe('diagram and SVG outputs', () => {
  const store = createFsDiagramStore()

  test('the SVG and the diagram JSON are written through a symlink, which stays a symlink', async () => {
    const dir = makeDir('outputs-symlink')
    const svgTarget = join(dir, 'real.svg')
    const svgPath = join(dir, 'link.svg')
    const diagramTarget = join(dir, 'real.json')
    const diagramPath = join(dir, 'link.json')
    await Bun.write(svgTarget, 'old svg')
    await Bun.write(diagramTarget, 'old json')
    symlinkSync(svgTarget, svgPath)
    symlinkSync(diagramTarget, diagramPath)

    await store.writeSvg({ path: svgPath, svg: '<svg/>' })
    await store.writeDiagram({
      path: diagramPath,
      diagram: {
        schema: 'tiny',
        tables: [],
        groups: [],
        clusters: [],
        edges: [],
      },
    })

    expect(lstatSync(svgPath).isSymbolicLink()).toBe(true)
    expect(lstatSync(diagramPath).isSymbolicLink()).toBe(true)
    expect(await Bun.file(svgTarget).text()).toBe('<svg/>')
    expect((await store.readDiagram(diagramTarget)).schema).toBe('tiny')
    expect(readdirSync(dir).toSorted()).toStrictEqual([
      'link.json',
      'link.svg',
      'real.json',
      'real.svg',
    ])
  })

  test('the SVG and the viewer page can be written to a device such as /dev/null', async () => {
    await store.writeSvg({ path: '/dev/null', svg: '<svg/>' })
    await store.writePage({ path: '/dev/null', html: '<!doctype html>' })

    expect(lstatSync('/dev/null').isCharacterDevice()).toBe(true)
  })
})
