import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { benchOutRoot } from '#src/bench-cli/root'
import { benchMarkerFile, prepareBenchOutDir } from '#src/features/bench/index'

async function withTempDir(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'bench-out-dir-'))
  try {
    await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('bench output directory guard', () => {
  test('refuses to wipe a non-empty directory outside the allowed root without the bench marker', async () => {
    await withTempDir(async (root) => {
      const allowedRoot = join(root, 'out')
      const fixtures = join(root, 'fixtures')
      await mkdir(join(fixtures, 'private'), { recursive: true })
      await Bun.write(join(fixtures, 'private', 'schema.dbml'), 'Table a {}')

      const refusal = await prepareBenchOutDir({
        outDir: fixtures,
        allowedRoot,
      }).catch((error: unknown) => error)
      expect(refusal).toBeInstanceOf(Error)
      expect(String(refusal)).toContain('Refusing to wipe')
      expect(
        await Bun.file(join(fixtures, 'private', 'schema.dbml')).exists(),
      ).toBe(true)
    })
  })

  test('wipes a directory inside the allowed root and marks it', async () => {
    await withTempDir(async (root) => {
      const allowedRoot = join(root, 'out')
      const outDir = join(allowedRoot, 'run')
      await Bun.write(join(outDir, 'stale.html'), '')

      await prepareBenchOutDir({ outDir, allowedRoot })

      expect(await readdir(outDir)).toEqual([benchMarkerFile])
    })
  })

  test('accepts a new directory outside the allowed root and later reuses it through the marker', async () => {
    await withTempDir(async (root) => {
      const allowedRoot = join(root, 'out')
      const outDir = join(root, 'elsewhere')

      await prepareBenchOutDir({ outDir, allowedRoot })
      await Bun.write(join(outDir, 'index.html'), '')
      await prepareBenchOutDir({ outDir, allowedRoot })

      expect(await readdir(outDir)).toEqual([benchMarkerFile])
    })
  })

  test('refuses a path through a symlink inside the allowed root that points outside it', async () => {
    await withTempDir(async (root) => {
      const allowedRoot = join(root, 'out')
      const outside = join(root, 'outside')
      await mkdir(allowedRoot, { recursive: true })
      await Bun.write(join(outside, 'keep', 'schema.dbml'), 'Table a {}')
      await symlink(outside, join(allowedRoot, 'link'))

      const refusal = await prepareBenchOutDir({
        outDir: join(allowedRoot, 'link', 'keep'),
        allowedRoot,
      }).catch((error: unknown) => error)
      expect(refusal).toBeInstanceOf(Error)
      expect(
        await Bun.file(join(outside, 'keep', 'schema.dbml')).exists(),
      ).toBe(true)
    })
  })

  test('accepts a new nested directory under a symlinked allowed root', async () => {
    await withTempDir(async (root) => {
      const realRoot = join(root, 'real-out')
      const allowedRoot = join(root, 'out')
      await mkdir(realRoot, { recursive: true })
      await symlink(realRoot, allowedRoot)
      const outDir = join(allowedRoot, 'new', 'run')
      await Bun.write(join(realRoot, 'new', 'stale.html'), '')

      await prepareBenchOutDir({ outDir, allowedRoot })

      expect(await readdir(join(realRoot, 'new', 'run'))).toEqual([
        benchMarkerFile,
      ])
    })
  })

  test('the bench root allows the out directory at the repository root', () => {
    expect(benchOutRoot).toBe(resolve(import.meta.dir, '..', 'out'))
  })

  test('accepts the allowed root itself when it holds unrelated output such as profile runs', async () => {
    await withTempDir(async (root) => {
      const allowedRoot = join(root, 'out')
      await Bun.write(join(allowedRoot, 'profile', 'report.md'), '')

      await prepareBenchOutDir({ outDir: allowedRoot, allowedRoot })

      expect(await readdir(allowedRoot)).toEqual([benchMarkerFile])
    })
  })
})
