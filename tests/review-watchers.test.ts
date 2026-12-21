import { afterAll, describe, expect, test } from 'bun:test'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSchemaWatchers } from '#src/server/watchers'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-watchers-')))
const closers: (() => void)[] = []

afterAll(() => {
  for (const close of closers) close()
  rmSync(root, { recursive: true, force: true })
})

function makeDir(name: string) {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  return dir
}

function createRecorder() {
  const changed: string[] = []
  const watchers = createSchemaWatchers({
    debounceMs: 20,
    retryDelaysMs: [30, 60],
    onChange: (id) => {
      changed.push(id)
    },
  })
  closers.push(watchers.close)
  return { changed, watchers }
}

async function waitFor(isDone: () => boolean, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (!isDone()) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await Bun.sleep(20)
  }
}

describe('schema watchers', () => {
  test('an editor replacing a symlink target is seen when the real path is watched', async () => {
    const dir = makeDir('linked')
    mkdirSync(join(dir, 'real'))
    mkdirSync(join(dir, 'links'))
    const realPath = join(dir, 'real', 'shop.dbml')
    writeFileSync(realPath, 'Table a { id int }')
    symlinkSync(realPath, join(dir, 'links', 'shop.dbml'))
    const { changed, watchers } = createRecorder()

    await Bun.sleep(300)
    watchers.watchSchema({ id: 'shop', path: realPath })
    await Bun.sleep(300)
    changed.length = 0
    writeFileSync(join(dir, 'real', '.shop.dbml.tmp'), 'Table b { id int }')
    renameSync(join(dir, 'real', '.shop.dbml.tmp'), realPath)

    await waitFor(() => changed.length > 0, 2000)
    expect(changed).toStrictEqual(['shop'])
  })

  test('a folder that does not exist yet is watched once it appears, and a closed watcher stops retrying', async () => {
    const dir = join(makeDir('late'), 'schemas')
    const path = join(dir, 'shop.dbml')
    const { changed, watchers } = createRecorder()

    watchers.watchSchema({ id: 'shop', path })
    await Bun.sleep(80)
    expect(changed).toStrictEqual([])
    mkdirSync(dir)
    writeFileSync(path, 'Table a { id int }')
    await waitFor(() => changed.length > 0)
    expect(changed[0]).toBe('shop')

    const count = changed.length
    appendFileSync(path, '\nTable b { id int }\n')
    await waitFor(() => changed.length > count)

    const closed = createRecorder()
    const gone = join(makeDir('closed'), 'later')
    closed.watchers.watchSchema({ id: 'later', path: join(gone, 'a.dbml') })
    closed.watchers.close()
    mkdirSync(gone)
    writeFileSync(join(gone, 'a.dbml'), 'Table a { id int }')
    await Bun.sleep(200)
    expect(closed.changed).toStrictEqual([])
  })

  test('watching again while waiting for the folder retries at once', async () => {
    const dir = join(makeDir('again'), 'schemas')
    const path = join(dir, 'shop.dbml')
    const changed: string[] = []
    const watchers = createSchemaWatchers({
      debounceMs: 20,
      retryDelaysMs: [60_000],
      onChange: (id) => {
        changed.push(id)
      },
    })
    closers.push(watchers.close)

    watchers.watchSchema({ id: 'shop', path })
    mkdirSync(dir)
    writeFileSync(path, 'Table a { id int }')
    await Bun.sleep(100)
    expect(changed).toStrictEqual([])
    watchers.watchSchema({ id: 'shop', path })
    await waitFor(() => changed.length > 0)
    expect(changed).toStrictEqual(['shop'])
  })
})
