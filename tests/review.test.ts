import { afterAll, describe, expect, test } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createFsReviewStore,
  createFsSchemaSources,
  createFsServerSecrets,
} from '#src/adapters/fs/index'
import {
  addSchema,
  BannerAction,
  getBanner,
  getHealthProof,
  getHomePage,
  getPageVersion,
  getReviewPaths,
  getSchemaId,
  getSchemaPage,
  getServerState,
  getSourceHash,
  getWatchedPath,
  type Health,
  listSchemas,
  openSchema,
  parseRegistry,
  publishSchemaState,
  recordUpdate,
  registerSchema,
  renderHomePage,
  renderReviewPage,
  type ReviewEntry,
  type SecretsRead,
  type ServerControlDeps,
  type ServerHealth,
  SourceState,
  stopServer,
  UnverifiedReason,
  updateSchema,
  watchRegisteredSchemas,
  watchSchemaEvents,
} from '#src/features/review/index'
import type { SchemaSources } from '#src/ports'
import { createKeyedQueue } from '#src/shared/serial/index'

import {
  createBlockingSources,
  createMemorySources,
  createMemoryStore,
  createReviewDeps,
  getEntries,
  getLayoutCacheName,
  resolveAbsolute,
  savedLayoutOf,
  unexpected,
} from './review-support'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-')))
const testSecrets = { token: 't'.repeat(43), secret: 's'.repeat(43) }

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function makeDir(name: string) {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  return dir
}

function makeEntry(overrides: Partial<ReviewEntry> = {}): ReviewEntry {
  return {
    id: 'shop-0a1b2c3d',
    path: '/work/shop.dbml',
    layoutCache: false,
    ...overrides,
  }
}

describe('schema ids', () => {
  test('an id is the URL-safe file name plus a short hash of the absolute path', () => {
    const id = getSchemaId('/work/My Shop.v2.dbml')

    expect(id).toMatch(/^my-shop-v2-[0-9a-f]{8}$/)
    expect(getSchemaId('/work/My Shop.v2.dbml')).toBe(id)
    expect(getSchemaId('/other/My Shop.v2.dbml')).not.toBe(id)
    expect(encodeURIComponent(id)).toBe(id)
  })

  test('a name without URL-safe characters falls back to schema', () => {
    expect(getSchemaId('/work/схема.dbml')).toMatch(/^schema-[0-9a-f]{8}$/)
  })
})

describe('registry', () => {
  test('adding a schema twice keeps one entry and takes the latest layout cache flag', () => {
    const first = addSchema({
      entries: [],
      path: '/work/shop.dbml',
      layoutCache: false,
    })
    const second = addSchema({
      entries: first.entries,
      path: '/work/shop.dbml',
      layoutCache: true,
    })

    expect(second.entries).toStrictEqual([
      { id: first.entry.id, path: '/work/shop.dbml', layoutCache: true },
    ])
  })

  test('the registry round-trips through the state directory and an unreadable one is reported', async () => {
    const stateDir = makeDir('registry-state')
    const store = createFsReviewStore({ stateDir })
    const entry = recordUpdate({
      entry: makeEntry(),
      outcome: { kind: 'patched', steps: { insert: 1 } },
      layoutPath: '/work/shop.layout.json',
      sourceHash: 'abc',
      updatedAt: new Date('2026-12-15T10:00:00Z'),
    })

    expect(await store.readRegistry()).toStrictEqual({ kind: 'missing' })
    await store.writeRegistry([entry])
    expect(await store.readRegistry()).toStrictEqual({
      kind: 'found',
      entries: [entry],
    })

    writeFileSync(join(stateDir, 'registry.json'), '{"version": 2}')
    expect((await store.readRegistry()).kind).toBe('invalid')
    expect(parseRegistry('not json').kind).toBe('invalid')
  })

  test('an unreadable registry is moved aside before the first registration writes a new one, and the home page says so', async () => {
    const stateDir = makeDir('broken-registry-state')
    const registryPath = join(stateDir, 'registry.json')
    writeFileSync(registryPath, '{"version": 1, "schemas": [')
    const deps = createReviewDeps({
      sources: createMemorySources({ '/work/a.dbml': 'Table a { id int }' }),
      store: createFsReviewStore({ stateDir }),
    })

    expect(await getHomePage(deps)).toContain('Файл реестра не читается')
    const registered = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })

    const backupPath = join(
      stateDir,
      'registry.json.broken-2026-12-15T10-00-00.000Z',
    )
    expect(registered.kind).toBe('updated')
    expect(readFileSync(backupPath, 'utf8')).toBe('{"version": 1, "schemas": [')
    expect(deps.logged).toStrictEqual([
      expect.stringContaining(`moved to ${backupPath}`),
    ])
    expect(
      (await getEntries(deps.store)).map((entry) => entry.path),
    ).toStrictEqual(['/work/a.dbml'])
    const home = await getHomePage(deps)
    expect(home).toContain(`Нечитаемый реестр сохранён как ${backupPath}`)
    expect(home).not.toContain('Файл реестра не читается')
  })

  test('a refused update keeps the hash of the version on the page', () => {
    const entry = makeEntry({ sourceHash: 'shown' })
    const refused = recordUpdate({
      entry,
      outcome: { kind: 'too-many-changes', changedTables: 5, tables: 9 },
      layoutPath: '/work/shop.layout.json',
      sourceHash: 'new',
      updatedAt: new Date('2026-12-15T10:00:00Z'),
    })

    expect(refused.sourceHash).toBe('shown')
    expect(refused.outcome?.kind).toBe('too-many-changes')
  })

  test('diagram files are only read for ids that cannot leave the diagrams folder', async () => {
    const stateDir = makeDir('diagram-state')
    const store = createFsReviewStore({ stateDir })
    await store.writeDiagram({ id: 'shop-0a1b2c3d', svg: '<svg/>' })

    expect(await store.readDiagram('shop-0a1b2c3d')).toBe('<svg/>')
    expect(await store.readDiagram('../registry')).toBeUndefined()
  })

  test('the server secrets of a port are written atomically with mode 0600, and a corrupted file reads as invalid', async () => {
    const stateDir = join(makeDir('secrets-state'), 'dbml-viewer')
    const store = createFsServerSecrets({ stateDir, port: 4600 })
    const path = join(stateDir, 'server-4600.json')

    expect(await store.read()).toStrictEqual({ kind: 'missing' })
    await store.write(testSecrets)
    expect(await store.read()).toStrictEqual({
      kind: 'found',
      secrets: testSecrets,
    })
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(stateDir).mode & 0o777).toBe(0o700)
    expect(
      await createFsServerSecrets({ stateDir, port: 4601 }).read(),
    ).toStrictEqual({ kind: 'missing' })

    for (const corrupted of ['', '{"token": "', '{"token": "short"}']) {
      writeFileSync(path, corrupted)
      expect((await store.read()).kind).toBe('invalid')
    }
    await store.write(testSecrets)
    expect((await store.read()).kind).toBe('found')
    expect(readdirSync(stateDir)).toStrictEqual(['server-4600.json'])
    await store.remove()
    expect(await store.read()).toStrictEqual({ kind: 'missing' })
  })
})

describe('review paths', () => {
  test('state and layout cache follow the XDG variables and default under the home directory', () => {
    expect(getReviewPaths({ env: {}, home: '/home/me' })).toStrictEqual({
      stateDir: '/home/me/.local/state/dbml-viewer',
      layoutCacheDir: '/home/me/.cache/dbml-viewer',
    })
    expect(
      getReviewPaths({
        env: { XDG_STATE_HOME: '/state', XDG_CACHE_HOME: '/cache' },
        home: '/home/me',
      }),
    ).toStrictEqual({
      stateDir: '/state/dbml-viewer',
      layoutCacheDir: '/cache/dbml-viewer',
    })
  })
})

describe('schema sources', () => {
  test('only existing regular .dbml files can be registered', async () => {
    const dir = makeDir('sources')
    writeFileSync(join(dir, 'shop.dbml'), 'Table a { id int }')
    writeFileSync(join(dir, 'secret.txt'), 'secret')
    mkdirSync(join(dir, 'folder.dbml'))
    symlinkSync(join(dir, 'secret.txt'), join(dir, 'link.dbml'))
    const sources = createFsSchemaSources()

    expect(await sources.inspect(join(dir, 'shop.dbml'))).toStrictEqual({
      kind: 'dbml-file',
      realPath: join(dir, 'shop.dbml'),
    })
    expect(await sources.inspect(join(dir, 'missing.dbml'))).toStrictEqual({
      kind: 'missing',
    })
    expect((await sources.inspect(join(dir, 'folder.dbml'))).kind).toBe(
      'not-a-dbml-file',
    )
    expect((await sources.inspect(join(dir, 'link.dbml'))).kind).toBe(
      'not-a-dbml-file',
    )
    expect(await sources.read(join(dir, 'missing.dbml'))).toBeUndefined()
  })

  test('a symlinked schema keeps its own path for the id and the layout file and records the real path to watch', async () => {
    const dir = makeDir('linked-sources')
    mkdirSync(join(dir, 'real'))
    mkdirSync(join(dir, 'links'))
    writeFileSync(join(dir, 'real', 'shop.dbml'), 'Table a { id int }')
    symlinkSync(join(dir, 'real', 'shop.dbml'), join(dir, 'links', 'shop.dbml'))
    const deps = createReviewDeps({ sources: createFsSchemaSources() })
    const linkPath = join(dir, 'links', 'shop.dbml')

    const registered = await registerSchema(deps, {
      path: linkPath,
      layoutCache: false,
      relayout: false,
    })

    expect(
      registered.kind === 'updated' ? registered.entry : undefined,
    ).toMatchObject({
      id: getSchemaId(linkPath),
      path: linkPath,
      realPath: join(dir, 'real', 'shop.dbml'),
      layoutPath: join(dir, 'links', 'shop.layout.json'),
    })
    const [entry] = await getEntries(deps.store)
    expect(entry === undefined ? undefined : getWatchedPath(entry)).toBe(
      join(dir, 'real', 'shop.dbml'),
    )
    const plain = addSchema({
      entries: [],
      path: '/work/a.dbml',
      realPath: '/work/a.dbml',
      layoutCache: false,
    }).entry
    expect(plain).toStrictEqual({
      id: getSchemaId('/work/a.dbml'),
      path: '/work/a.dbml',
      layoutCache: false,
    })
    expect(getWatchedPath(plain)).toBe('/work/a.dbml')
  })
})

describe('banner', () => {
  test('maps the source state and the last outcome to a message and its actions', () => {
    const delivered = makeEntry({ outcome: { kind: 'unchanged' } })
    expect(getBanner({ entry: delivered, state: SourceState.Current })).toBe(
      undefined,
    )
    expect(
      getBanner({ entry: delivered, state: SourceState.Changed }),
    ).toStrictEqual({
      message: 'Файл изменился',
      actions: [BannerAction.Update],
    })
    expect(getActions(delivered, SourceState.Missing)).toStrictEqual([])
    expect(
      getActions(
        makeEntry({
          outcome: { kind: 'too-many-changes', changedTables: 5, tables: 9 },
        }),
        SourceState.Changed,
      ),
    ).toStrictEqual([BannerAction.Relayout])
    expect(
      getBanner({
        entry: makeEntry({
          outcome: { kind: 'too-many-changes', changedTables: 5, tables: 9 },
        }),
        state: SourceState.Changed,
      })?.message,
    ).toContain('Изменилось 5 из 9 таблиц')
    for (const outcome of [
      { kind: 'invalid-layout-file', reason: 'bad version' },
      { kind: 'unsafe-layout-path', reason: 'is a symbolic link' },
      { kind: 'failed', reason: '3:1 Expect a closing brace' },
    ] as const)
      expect(
        getActions(makeEntry({ outcome }), SourceState.Changed),
      ).toStrictEqual([BannerAction.Retry])
  })
})

describe('banner after a refused update', () => {
  test('a too-many-changes refusal disappears when the DBML is back at the version on the page, the other refusals stay', () => {
    const shown = 'Table a { id int }'
    const tooMany = makeEntry({
      sourceHash: getSourceHash(shown),
      updatedAt: '2026-12-15T10:00:00.000Z',
      outcome: { kind: 'too-many-changes', changedTables: 5, tables: 9 },
    })

    expect(getBanner({ entry: tooMany, state: SourceState.Current })).toBe(
      undefined,
    )
    for (const outcome of [
      { kind: 'invalid-layout-file', reason: 'bad version' },
      { kind: 'unsafe-layout-path', reason: 'is a symbolic link' },
      { kind: 'failed', reason: '3:1 Expect a closing brace' },
    ] as const)
      expect(
        getActions(makeEntry({ outcome }), SourceState.Current),
      ).toStrictEqual([BannerAction.Retry])
  })

  test('a corrupted or symlinked layout file with unchanged DBML shows the reason over the previous diagram', async () => {
    const shown = 'Table a { id int }'
    const deps = createReviewDeps({
      sources: createMemorySources({ '/work/a.dbml': shown }),
      savedLayout: savedLayoutOf(shown),
    })
    const registered = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })
    const id = registered.kind === 'updated' ? registered.entry.id : ''
    expect(await readBanner(deps, id)).toBe(undefined)

    for (const [read, message] of [
      [
        { kind: 'invalid', reason: 'bad version' },
        'не читается этой версией (bad version)',
      ],
      [
        { kind: 'unsafe', reason: 'is a symbolic link' },
        'символическая ссылка',
      ],
    ] as const) {
      deps.layout.store.readSavedLayout = () => Promise.resolve(read)
      await updateSchema(deps, { id, relayout: false })

      expect(await listSchemas(deps)).toMatchObject([
        {
          entry: { sourceHash: getSourceHash(shown) },
          state: SourceState.Current,
        },
      ])
      expect(await readBanner(deps, id)).toContain(message)
      expect(await deps.store.readDiagram(id)).toContain('<svg')
    }
  })

  test('too many changes, then a revert to the version on the page, shows no banner', async () => {
    const shown = 'Table a { id int }'
    const files: Record<string, string> = { '/work/a.dbml': shown }
    const deps = createReviewDeps({
      sources: createMemorySources(files),
      savedLayout: savedLayoutOf(shown),
    })
    const registered = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })
    const id = registered.kind === 'updated' ? registered.entry.id : ''

    files['/work/a.dbml'] = `${shown}\nTable b { id int }\nTable c { id int }`
    const refused = await updateSchema(deps, { id, relayout: false })
    expect(
      refused.kind === 'updated' ? refused.outcome.kind : refused.kind,
    ).toBe('too-many-changes')
    expect(await readBanner(deps, id)).toContain('больше трети')

    files['/work/a.dbml'] = shown
    expect(await readBanner(deps, id)).toBe(undefined)
  })

  test('a DBML parse error keeps its banner until an update of the fixed DBML is delivered', async () => {
    const shown = 'Table a { id int }'
    const files: Record<string, string> = { '/work/a.dbml': shown }
    const deps = createReviewDeps({
      sources: createMemorySources(files),
      savedLayout: savedLayoutOf(shown),
    })
    const registered = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })
    const id = registered.kind === 'updated' ? registered.entry.id : ''

    files['/work/a.dbml'] = 'Table a {\n  id int pk\n'
    await updateSchema(deps, { id, relayout: false })
    expect(await readBanner(deps, id)).toMatch(
      /Раскладка не обновлена: \d+:\d+ /,
    )

    files['/work/a.dbml'] = shown
    expect(await readBanner(deps, id)).toMatch(
      /Раскладка не обновлена: \d+:\d+ /,
    )
    const fixed = await updateSchema(deps, { id, relayout: false })
    expect(fixed.kind === 'updated' ? fixed.outcome.kind : fixed.kind).toBe(
      'unchanged',
    )
    expect(await readBanner(deps, id)).toBe(undefined)
  })
})

describe('live page state', () => {
  const path = '/work/a.dbml'
  const shown = 'Table a { id int }'

  async function register(deps: ReturnType<typeof createReviewDeps>) {
    const registered = await registerSchema(deps, {
      path,
      layoutCache: false,
      relayout: false,
    })
    return registered.kind === 'updated' ? registered.entry.id : ''
  }

  test('reverting the DBML after too many changes clears the banner live, over the same version', async () => {
    const files: Record<string, string> = { [path]: shown }
    const deps = createReviewDeps({
      sources: createMemorySources(files),
      savedLayout: savedLayoutOf(shown),
    })
    const id = await register(deps)
    const version = getPageVersion(await deps.store.readDiagram(id))
    expect(lastState(deps)).toMatchObject({ version })

    files[path] = `${shown}\nTable b { id int }\nTable c { id int }`
    await updateSchema(deps, { id, relayout: false })
    expect(lastState(deps)?.version).toBe(version)
    expect(lastState(deps)?.banner?.message).toContain('больше трети')
    expect(lastState(deps)?.banner?.actions).toStrictEqual([
      BannerAction.Relayout,
    ])

    files[path] = shown
    await publishSchemaState(deps, id)
    expect(lastState(deps)?.version).toBe(version)
    expect(lastState(deps)?.banner).toBe(undefined)
  })

  test('a deleted DBML pushes the missing banner without buttons', async () => {
    const files: Record<string, string> = { [path]: shown }
    const deps = createReviewDeps({
      sources: createMemorySources(files),
      savedLayout: savedLayoutOf(shown),
    })
    const id = await register(deps)

    files[path] = `${shown}\nTable b { id int }`
    await publishSchemaState(deps, id)
    expect(lastState(deps)?.banner?.message).toBe('Файл изменился')
    delete files[path]
    await publishSchemaState(deps, id)
    expect(lastState(deps)?.banner).toStrictEqual({
      message: `Файл схемы не найден: ${path}. Показана последняя отрисованная версия.`,
      actions: [],
    })
  })

  test('saving the DBML again after a failed first open keeps the parse reason and its retry', async () => {
    const files: Record<string, string> = { [path]: 'Table a {\n  id int pk\n' }
    const deps = createReviewDeps({ sources: createMemorySources(files) })
    const id = await register(deps)
    const firstBanner = lastState(deps)?.banner
    expect(firstBanner?.message).toMatch(/^Раскладка не обновлена: \d+:\d+ /)

    files[path] = 'Table a {\n  id int pk\n  name text\n'
    await publishSchemaState(deps, id)
    expect(lastState(deps)).toStrictEqual({
      version: getPageVersion(undefined),
      banner: firstBanner,
    })
    expect(firstBanner?.actions).toStrictEqual([BannerAction.Retry])
  })

  test('nothing is pushed for an unknown schema', async () => {
    const deps = createReviewDeps({ sources: createMemorySources({}) })

    await publishSchemaState(deps, 'nope')
    expect(deps.published).toStrictEqual([])
  })

  test('a page requested during an update waits for it and shows the SVG and banner of one version', async () => {
    const next = 'Table a {\n  id int\n  name text\n}'
    const files: Record<string, string> = { [path]: shown }
    const memory = createMemorySources(files)
    let gate = Promise.resolve()
    const sources: SchemaSources = {
      inspect: memory.inspect,
      read: async (read) => {
        await gate
        return memory.read(read)
      },
    }
    const deps = createReviewDeps({
      sources,
      savedLayout: savedLayoutOf(shown),
    })
    const id = await register(deps)
    const before = await deps.store.readDiagram(id)

    files[path] = next
    deps.layout.store.readSavedLayout = () =>
      Promise.resolve(savedLayoutOf(next))
    const { promise, resolve } = Promise.withResolvers<undefined>()
    gate = promise.then(() => undefined)
    const updating = updateSchema(deps, { id, relayout: false })
    const page = getSchemaPage(deps, id)
    await Bun.sleep(10)
    resolve(undefined)
    const [updated, shownPage] = await Promise.all([updating, page])

    expect(
      updated.kind === 'updated' ? updated.outcome.kind : updated.kind,
    ).toBe('unchanged')
    const after = await deps.store.readDiagram(id)
    expect(after).not.toBe(before)
    const html = shownPage.kind === 'page' ? shownPage.html : ''
    expect(html).toContain(`data-version="${getPageVersion(after)}"`)
    expect(html).toContain('name')
    expect(await readBanner(deps, id)).toBe(undefined)
  })
})

describe('pages', () => {
  const hostile = makeEntry({
    id: 'x-0a1b2c3d',
    path: '/work/<script>alert(1)</script>&"\'.dbml',
    updatedAt: '2026-12-15T10:00:00.000Z',
    outcome: { kind: 'failed', reason: '<img src=x onerror=alert(1)>' },
  })

  test('the home page escapes schema names and paths', () => {
    const html = renderHomePage({
      items: [{ entry: hostile, state: SourceState.Missing }],
      registry: { invalidReason: undefined, backups: [] },
    })

    expect(html).not.toContain('<script>alert')
    expect(html).toContain(
      '&lt;script&gt;alert(1)&lt;/script&gt;&amp;&quot;&#39;',
    )
    expect(html).toContain('файл не найден')
    expect(html).toContain('href="/s/x-0a1b2c3d"')
  })

  test('the schema page escapes the banner and carries no token', () => {
    const html = renderReviewPage({
      entry: hostile,
      svg: undefined,
      banner: getBanner({ entry: hostile, state: SourceState.Changed }),
    })

    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('data-token')
    expect(html).not.toContain('authorization')
    expect(html).toContain('<button type="button" data-action="retry">')
    expect(html).toContain('data-action="relayout" hidden')
  })

  test('the schema page loads its client code and stylesheet as assets and passes the schema id as data, escaped', () => {
    const closing = makeEntry({
      id: 'x-0a1b2c3d',
      path: '/work/</script><script>alert(1)</script>.dbml',
      outcome: { kind: 'failed', reason: '</script><script>alert(2)</script>' },
    })
    const html = renderReviewPage({
      entry: closing,
      svg: undefined,
      banner: getBanner({ entry: closing, state: SourceState.Changed }),
    })

    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&lt;/script&gt;&lt;script&gt;alert(2)')
    expect(html).toContain(
      '<script type="module" src="/assets/schema-page.js"></script>',
    )
    expect(html).toContain('<link rel="stylesheet" href="/assets/review.css">')
    expect(html).toContain('data-schema="x-0a1b2c3d"')
    expect(html).not.toContain('EventSource')
    expect(html.match(/<script[ >]/g)).toHaveLength(2)
  })

  test('a registered schema whose file is gone is listed as missing', async () => {
    const entry = makeEntry({ sourceHash: getSourceHash('Table a { id int }') })
    const deps = {
      store: createMemoryStore([entry]),
      sources: createMemorySources({}),
      queue: createKeyedQueue(),
    }

    expect(await listSchemas(deps)).toStrictEqual([
      { entry, state: SourceState.Missing },
    ])
    expect(await getHomePage(deps)).toContain('файл не найден')
    const page = await getSchemaPage(deps, entry.id)
    expect(page.kind).toBe('page')
    expect(await getSchemaPage(deps, 'nope')).toStrictEqual({
      kind: 'unknown-schema',
    })
  })
})

describe('updates', () => {
  test('updates of one schema run one at a time, updates of different schemas in parallel', async () => {
    const waiting: (() => void)[] = []
    const deps = createReviewDeps({
      sources: createBlockingSources({
        sourcesByPath: {
          '/work/a.dbml': 'Table a { id int }',
          '/work/b.dbml': 'Table b { id int }',
        },
        waiting,
      }),
    })
    const a = addSchema({
      entries: [],
      path: '/work/a.dbml',
      layoutCache: false,
    })
    const b = addSchema({
      entries: a.entries,
      path: '/work/b.dbml',
      layoutCache: false,
    })
    await deps.store.writeRegistry(b.entries)
    const releaseAll = async () => {
      for (const release of waiting.splice(0)) release()
      await Bun.sleep(10)
    }

    const sameSchema = Promise.all([
      updateSchema(deps, { id: a.entry.id, relayout: false }),
      updateSchema(deps, { id: a.entry.id, relayout: false }),
    ])
    await Bun.sleep(10)
    expect(waiting).toHaveLength(1)
    await releaseAll()
    expect(waiting).toHaveLength(1)
    await releaseAll()
    await sameSchema

    const twoSchemas = Promise.all([
      updateSchema(deps, { id: a.entry.id, relayout: false }),
      updateSchema(deps, { id: b.entry.id, relayout: false }),
    ])
    await Bun.sleep(10)
    expect(waiting).toHaveLength(2)
    await releaseAll()
    const results = await twoSchemas

    expect(results.map((result) => result.kind)).toStrictEqual([
      'updated',
      'updated',
    ])
    expect(
      (await getEntries(deps.store)).map((entry) => entry.outcome?.kind),
    ).toStrictEqual(['invalid-layout-file', 'invalid-layout-file'])
    expect(deps.published).toHaveLength(4)
  })

  test('registration accepts only absolute paths to existing .dbml files', async () => {
    const deps = createReviewDeps({
      sources: createMemorySources({ '/work/a.dbml': 'Table a { id int }' }),
    })

    for (const path of ['a.dbml', '/work/a.txt', '/work/missing.dbml'])
      expect(
        (
          await registerSchema(deps, {
            path,
            layoutCache: false,
            relayout: false,
          })
        ).kind,
      ).toBe('rejected')
    const registered = await registerSchema(deps, {
      path: '/work/../work/a.dbml',
      layoutCache: false,
      relayout: false,
    })
    expect(registered.kind).toBe('updated')
    expect(
      (await getEntries(deps.store)).map((entry) => entry.path),
    ).toStrictEqual(['/work/a.dbml'])
  })

  test('a DBML syntax error is recorded as a failed update with the parser position', async () => {
    const source = 'Table a {\n  id int pk\n'
    const deps = createReviewDeps({
      sources: createMemorySources({ '/work/a.dbml': source }),
    })

    const result = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })

    expect(result.kind === 'updated' ? result.outcome.kind : result.kind).toBe(
      'failed',
    )
    expect(
      result.kind === 'updated' && result.outcome.kind === 'failed'
        ? result.outcome.reason
        : '',
    ).toMatch(/^\d+:\d+ /)
  })
})

describe('watching', () => {
  test('startup watches every stored entry at its watched path without reading any schema', async () => {
    const linked = {
      ...makeEntry({ id: 'b-0a1b2c3d', path: '/links/b.dbml' }),
      realPath: '/real/b.dbml',
    }
    const deps = createReviewDeps({
      sources: {
        inspect: unexpected,
        read: unexpected,
      },
      store: createMemoryStore([makeEntry(), linked]),
    })

    expect(await watchRegisteredSchemas(deps)).toBe(2)
    expect(deps.watched).toStrictEqual([
      { id: 'shop-0a1b2c3d', path: '/work/shop.dbml' },
      { id: 'b-0a1b2c3d', path: '/real/b.dbml' },
    ])
    expect(await watchSchemaEvents(deps, 'nope')).toStrictEqual({
      kind: 'unknown-schema',
    })
    expect(await watchSchemaEvents(deps, linked.id)).toStrictEqual({
      kind: 'watched',
    })
    expect(deps.watched).toHaveLength(3)
  })

  test('registration watches the schema before its first update', async () => {
    const deps = createReviewDeps({
      sources: createMemorySources({ '/work/a.dbml': 'Table a { id int }' }),
    })

    await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })

    expect(deps.watched).toStrictEqual([
      { id: getSchemaId('/work/a.dbml'), path: '/work/a.dbml' },
    ])
  })
})

describe('update races', () => {
  test('a registration during a running update keeps its layout cache flag', async () => {
    const waiting: (() => void)[] = []
    const deps = createReviewDeps({
      sources: createBlockingSources({
        sourcesByPath: { '/work/a.dbml': 'Table a { id int }' },
        waiting,
      }),
    })
    const added = addSchema({
      entries: [],
      path: '/work/a.dbml',
      layoutCache: false,
    })
    await deps.store.writeRegistry(added.entries)

    const running = updateSchema(deps, { id: added.entry.id, relayout: false })
    await Bun.sleep(10)
    const second = registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: true,
      relayout: false,
    })
    await Bun.sleep(10)
    expect((await getEntries(deps.store))[0]?.layoutCache).toBe(true)
    for (const release of waiting.splice(0)) release()
    const first = await running
    expect(first.kind === 'updated' ? first.entry.layoutCache : false).toBe(
      true,
    )
    await Bun.sleep(10)
    for (const release of waiting.splice(0)) release()
    await second

    expect(await getEntries(deps.store)).toStrictEqual([
      {
        ...added.entry,
        layoutCache: true,
        layoutPath: '/cache/' + getLayoutCacheName(added.entry.path),
        updatedAt: '2026-12-15T10:00:00.000Z',
        outcome: { kind: 'invalid-layout-file', reason: 'test layout' },
      },
    ])
  })

  test('the hash on the page belongs to the text that was laid out, read once', async () => {
    const shown = 'Table a { id int }'
    const reads = [shown, 'Table a { id int\n  name text }']
    const deps = createReviewDeps({
      sources: {
        inspect: (path) =>
          Promise.resolve({ kind: 'dbml-file', realPath: path }),
        read: () => Promise.resolve(reads.shift()),
      },
      savedLayout: savedLayoutOf(shown),
    })

    const result = await registerSchema(deps, {
      path: '/work/a.dbml',
      layoutCache: false,
      relayout: false,
    })

    expect(
      result.kind === 'updated' ? result.outcome : undefined,
    ).toStrictEqual({ kind: 'unchanged' })
    expect(reads).toHaveLength(1)
    expect((await getEntries(deps.store))[0]?.sourceHash).toBe(
      getSourceHash(shown),
    )
  })
})

const found = { kind: 'found', secrets: testSecrets } as const
const nonce = 'nonce-0123456789abcdef'

describe('server control', () => {
  test('a running server is ours only when it proves the secret for our nonce', () => {
    const state = (health: ServerHealth, secrets: SecretsRead = found) =>
      getServerState({ health, secrets, nonce, version: '1' })

    expect(state({ kind: 'down' }).kind).toBe('down')
    expect(state(up('1')).kind).toBe('ours')
    expect(state(up('0')).kind).toBe('outdated')
    expect(state({ kind: 'unknown' }).kind).toBe('foreign')
    expect(state(up('1', { name: 'other' })).kind).toBe('foreign')
    expect(state(up('1', { proof: 'forged' }))).toStrictEqual({
      kind: 'unverified',
      health: { name: 'dbml-viewer', version: '1', pid: 7, proof: 'forged' },
      reason: UnverifiedReason.WrongProof,
    })
    expect(
      state(up('1', { proof: getHealthProof({ secret: 'other', nonce }) })),
    ).toMatchObject({ kind: 'unverified', reason: UnverifiedReason.WrongProof })
    expect(state(up('1', { proof: undefined }))).toMatchObject({
      kind: 'unverified',
      reason: UnverifiedReason.WrongProof,
    })
    expect(state(up('1'), { kind: 'missing' })).toMatchObject({
      kind: 'unverified',
      reason: UnverifiedReason.NoSecrets,
    })
    expect(state(up('1'), { kind: 'invalid', reason: 'bad' })).toMatchObject({
      kind: 'unverified',
      reason: UnverifiedReason.InvalidSecrets,
    })
  })

  test('open starts a server that is down, waits for it and registers the schema', async () => {
    let isStarted = false
    const registered: string[] = []
    const deps: ServerControlDeps = {
      server: {
        health: (given) =>
          Promise.resolve(isStarted ? up('1', {}, given) : { kind: 'down' }),
        register: ({ token, schema }) => {
          registered.push(`${token}:${schema.path}`)
          return Promise.resolve({
            kind: 'ok',
            value: {
              id: 'a-1',
              url: 'http://localhost:1/s/a-1',
              outcome: { kind: 'unchanged' },
            },
          })
        },
        shutdown: () => Promise.resolve({ kind: 'ok', value: undefined }),
      },
      process: {
        start: () => {
          isStarted = true
        },
      },
      secrets: {
        read: () => Promise.resolve(isStarted ? found : { kind: 'missing' }),
      },
      sleep: () => Promise.resolve(),
      createNonce: () => nonce,
      version: '1',
    }

    const result = await openSchema(deps, {
      path: resolveAbsolute('/work/a.dbml'),
      layoutCache: false,
      relayout: false,
    })

    expect(result.kind === 'opened' ? result.started : undefined).toBe(true)
    expect(registered).toStrictEqual([`${testSecrets.token}:/work/a.dbml`])
  })

  test('open never sends the token to a server it cannot verify and times out on one that never answers', async () => {
    const input = {
      path: resolveAbsolute('/work/a.dbml'),
      layoutCache: false,
      relayout: false,
    }

    expect(
      (await openSchema(control(up('1', { name: 'other' })), input)).kind,
    ).toBe('port-taken')
    expect(
      await openSchema(control(up('0', { proof: 'forged' })), input),
    ).toMatchObject({ kind: 'unverified', health: { pid: 7 } })
    expect((await stopServer(control(up('1', { proof: 'forged' })))).kind).toBe(
      'unverified',
    )
    expect((await openSchema(control({ kind: 'down' }), input)).kind).toBe(
      'start-timeout',
    )
  })
})

function control(health: ServerHealth): ServerControlDeps {
  return {
    server: {
      health: () => Promise.resolve(health),
      register: () => Promise.reject(new Error('not expected')),
      shutdown: () => Promise.reject(new Error('not expected')),
    },
    process: { start: () => undefined },
    secrets: { read: () => Promise.resolve(found) },
    sleep: () => Promise.resolve(),
    createNonce: () => nonce,
    version: '1',
  }
}

function lastState(deps: ReturnType<typeof createReviewDeps>) {
  return deps.published.at(-1)?.state
}

function getActions(entry: ReviewEntry, state: SourceState) {
  return getBanner({ entry, state })?.actions
}

async function readBanner(
  deps: Parameters<typeof getSchemaPage>[0],
  id: string,
) {
  const page = await getSchemaPage(deps, id)
  const html = page.kind === 'page' ? page.html : ''
  if (/<div id="review-banner"[^>]* hidden>/.test(html)) return undefined
  return /<span id="review-banner-text">([^<]*)<\/span>/.exec(html)?.[1]
}

function up(
  version: string,
  overrides: Partial<Health> = {},
  forNonce = nonce,
): ServerHealth {
  return {
    kind: 'up',
    health: {
      name: 'dbml-viewer',
      version,
      pid: 7,
      proof: getHealthProof({ secret: testSecrets.secret, nonce: forNonce }),
      ...overrides,
    },
  }
}
