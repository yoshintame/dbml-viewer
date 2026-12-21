import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { createFsDiagramStore } from '#src/adapters/fs/index'
import { runBenchCommand } from '#src/bench-cli/commands'

import { loadTestDeps } from './deps'

const checkout = resolve(import.meta.dir, '..')
const quickBench = [
  '--only',
  'chinook',
  '--stability',
  '',
  '--scale',
  '0.05',
  '--refine-passes',
  '0',
]

let root = ''
let elsewhere = ''

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'dev-cli-')))
  elsewhere = join(root, 'elsewhere')
  mkdirSync(elsewhere)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function runEntry(entry: string, argv: string[]) {
  return Bun.spawnSync(['bun', join(checkout, entry), ...argv], {
    cwd: elsewhere,
    stdout: 'pipe',
    stderr: 'pipe',
  })
}

describe('development CLIs run from another working directory', () => {
  test('bench reads the fixtures of the checkout and resolves -o against the working directory', () => {
    const bench = runEntry('src/bench-cli/main.ts', [
      ...quickBench,
      '-o',
      'run',
    ])

    expect(bench.exitCode).toBe(0)
    expect(existsSync(join(elsewhere, 'run', 'chinook'))).toBe(true)
    expect(existsSync(join(elsewhere, 'run', 'index.html'))).toBe(true)
  }, 60_000)

  test('bench without -o writes to the out root it is given, not to the working directory', async () => {
    const logs = spyOn(console, 'log').mockImplementation(() => undefined)
    try {
      const outRoot = join(root, 'out')
      expect(
        await runBenchCommand({
          argv: quickBench,
          loadDeps: async () => ({
            ...(await loadTestDeps()),
            store: createFsDiagramStore(),
          }),
          fixturesRoot: join(checkout, 'fixtures'),
          outRoot,
          cwd: elsewhere,
        }),
      ).toBe(0)
      expect(existsSync(join(outRoot, 'index.html'))).toBe(true)
      expect(existsSync(join(elsewhere, 'out'))).toBe(false)
    } finally {
      logs.mockRestore()
    }
  }, 60_000)

  test('bench rejects an unknown --only fixture with exit 2 before it wipes the out directory', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const outRoot = join(root, 'out-unknown')
      const stale = join(outRoot, 'stale.html')
      await Bun.write(stale, '')
      expect(
        await runBenchCommand({
          argv: ['--only', 'chinook,forem-missing'],
          loadDeps: async () => ({
            ...(await loadTestDeps()),
            store: createFsDiagramStore(),
          }),
          fixturesRoot: join(checkout, 'fixtures'),
          outRoot,
          cwd: elsewhere,
        }),
      ).toBe(2)
      expect(existsSync(stale)).toBe(true)
      const message = String(errors.mock.calls[0]?.[0])
      expect(message).toContain('forem-missing')
      expect(message).toContain('chinook')
      expect(message).toContain('sakila')
    } finally {
      errors.mockRestore()
    }
  })

  test('bench rejects an unknown flag with the usage and exit 2', () => {
    const bench = runEntry('src/bench-cli/main.ts', ['--nope'])

    expect(bench.exitCode).toBe(2)
    expect(bench.stderr.toString()).toStartWith("Unknown option '--nope'")
    expect(bench.stderr.toString()).toContain('bun run bench')
  })

  test('profile reads the fixtures of the checkout and resolves --out against the working directory', () => {
    const profile = runEntry('src/profile-cli/main.ts', [
      'hierarchical',
      'sakila',
      '--seeds',
      '1',
      '--out',
      'profile',
    ])

    expect(profile.exitCode).toBe(0)
    expect(
      existsSync(join(elsewhere, 'profile', 'hierarchical.sakila.md')),
    ).toBe(true)
  }, 60_000)
})
