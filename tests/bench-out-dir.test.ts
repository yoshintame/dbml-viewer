import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { benchMarkerFile, prepareBenchOutDir } from '#src/bench/index'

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
})
