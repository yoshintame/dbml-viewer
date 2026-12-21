import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { z } from 'zod'

import { featureModules, runtimes } from '../oxlint.config'

const probes = {
  'src/features/layout/model/probe.ts': [
    "import type { EdgeRouter } from '#src/ports'",
    "import { createLibavoidRouter } from '#src/adapters/libavoid/index'",
    "import { layoutSchema } from '#src/features/layout/operations/layout-schema'",
    "import { toDiagramFile } from '../diagram-file'",
    "import type { RenderSvgInput } from '#src/features/render/model/svg'",
    "import { runCli } from '#src/cli/root'",
    "import { cloneState } from './optimizer/state'",
    "import { getBounds } from '#src/features/layout/model/geometry/index'",
    "import type { Schema } from '#src/features/schema/index'",
    "import { measure } from '#src/shared/probe/index'",
    "import { inferClusters } from '#src/features/layout/index'",
  ],
  'src/features/bench/operations/probe.ts': [
    "import type { EdgeRouter } from '#src/ports'",
    "import { createWorkerPool } from '#src/adapters/worker-pool/index'",
    "import { realizeState } from '#src/features/layout/model/optimizer/state'",
    "import { getHandPositions } from '../model/hand'",
    "import { layoutSchema } from '#src/features/layout/index'",
    "import { Variant } from '#src/features/bench/model/model'",
    "import { findFixture } from '#src/features/bench/index'",
  ],
  'src/features/render/index.ts': [
    "export { renderSvg } from './model/svg'",
    "export type { Schema } from '#src/features/schema/model/model'",
  ],
  'src/features/render/model/probe.ts': [
    "export const title = process.env['TITLE']",
  ],
  'src/shared/random/probe.ts': [
    "import type { Schema } from '#src/features/schema/index'",
    "import type { EdgeRouter } from '#src/ports'",
  ],
  'src/ports.ts': [
    "import type { Positions } from '#src/features/layout/index'",
    "import type { ColumnsState } from '#src/features/layout/model/optimizer/state'",
  ],
  'src/adapters/elk/probe.ts': [
    "import type { StartLayouts } from '#src/ports'",
    "import { getTableWidth } from '#src/features/layout/index'",
    "import { layoutSchema } from '#src/features/layout/operations/layout-schema'",
    "import { startWorker } from '#src/worker/root'",
    "import { loadAvoid } from '#src/adapters/libavoid/index'",
  ],
  'src/adapters/fs/probe.ts': [
    "import type { DiagramStore } from '#src/ports'",
    "import { parseDiagramFile } from '#src/features/layout/index'",
    "import { runProfileCommand } from '#src/profile-cli/commands'",
  ],
  'src/profile-cli/spikes/probe.ts': [
    "import { buildRouter } from '#src/adapters/libavoid/index'",
    "import { getTableRects } from '#src/features/layout/index'",
    "import { realizeState } from '#src/features/layout/model/optimizer/state'",
  ],
  'src/features/review/model/probe.ts': [
    "import type { ReviewStore } from '#src/ports'",
    "import { updateSchema } from '#src/features/review/operations/update-schema'",
    "import { renderViewerPage } from '#src/features/render/index'",
    "import { getSchemaId } from './schema-id'",
  ],
  'src/features/review/operations/probe.ts': [
    "import { createFsReviewStore } from '#src/adapters/fs/index'",
    "import { createRequestHandler } from '#src/server/routes'",
    "import { getBanner } from '../model/banner'",
    "import { layoutDbmlFile } from '#src/features/layout/index'",
  ],
  'src/features/review/ui/probe.ts': [
    "import { ReviewEvent } from '#src/features/review/model/routes'",
    "import type { ReviewStore } from '#src/ports'",
    "import { updateSchema } from '#src/features/review/operations/update-schema'",
    "import { getSchemaId } from '#src/features/review/index'",
    "import { renderSvg } from '#src/features/render/index'",
    "import { readFile } from 'node:fs/promises'",
    "import { createRequestHandler } from '#src/server/routes'",
  ],
  'src/server/main.ts': [
    "import { startServer } from './root'",
    "import { createRequestHandler } from './routes'",
  ],
  'src/server/routes.ts': [
    "import { getBanner } from '#src/features/review/model/banner'",
    "import { serverName } from '#src/features/review/index'",
    "export const port = process.env['PORT']",
  ],
  'src/cli/main.ts': [
    "import { runCli } from './root'",
    "import { runCommand } from './commands'",
    "import { loadAvoid } from '#src/adapters/libavoid/index'",
  ],
  'src/cli/commands.ts': [
    "import { layoutSchema } from '#src/features/layout/index'",
    "import { toDiagramFile } from '#src/features/layout/model/diagram-file'",
  ],
  'src/cli/root.ts': [
    "import { createElkStartLayouts } from '#src/adapters/elk/index'",
    "import { runCommand } from './commands'",
    "export const seed = process.env['SEED']",
  ],
}

const expectedViolations = [
  "src/adapters/elk/probe.ts: no-restricted-imports '#src/features/layout/operations/layout-schema'",
  "src/adapters/elk/probe.ts: no-restricted-imports '#src/worker/root'",
  "src/adapters/fs/probe.ts: no-restricted-imports '#src/profile-cli/commands'",
  "src/cli/commands.ts: no-restricted-imports '#src/features/layout/model/diagram-file'",
  "src/cli/main.ts: no-restricted-imports '#src/adapters/libavoid/index'",
  "src/cli/main.ts: no-restricted-imports './commands'",
  "src/features/bench/operations/probe.ts: no-restricted-imports '#src/adapters/worker-pool/index'",
  "src/features/bench/operations/probe.ts: no-restricted-imports '#src/features/bench/index'",
  "src/features/bench/operations/probe.ts: no-restricted-imports '#src/features/layout/model/optimizer/state'",
  "src/features/bench/operations/probe.ts: no-restricted-imports '../model/hand'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/adapters/libavoid/index'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/cli/root'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/features/layout/index'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/features/layout/operations/layout-schema'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/features/render/model/svg'",
  "src/features/layout/model/probe.ts: no-restricted-imports '#src/ports'",
  "src/features/layout/model/probe.ts: no-restricted-imports '../diagram-file'",
  "src/features/render/index.ts: no-restricted-imports '#src/features/schema/model/model'",
  'src/features/render/model/probe.ts: no-process-env',
  "src/features/review/model/probe.ts: no-restricted-imports '#src/features/review/operations/update-schema'",
  "src/features/review/model/probe.ts: no-restricted-imports '#src/ports'",
  "src/features/review/operations/probe.ts: no-restricted-imports '#src/adapters/fs/index'",
  "src/features/review/operations/probe.ts: no-restricted-imports '#src/server/routes'",
  "src/features/review/operations/probe.ts: no-restricted-imports '../model/banner'",
  "src/features/review/ui/probe.ts: no-restricted-imports '#src/features/review/index'",
  "src/features/review/ui/probe.ts: no-restricted-imports '#src/features/review/operations/update-schema'",
  "src/features/review/ui/probe.ts: no-restricted-imports '#src/ports'",
  "src/features/review/ui/probe.ts: no-restricted-imports '#src/server/routes'",
  "src/features/review/ui/probe.ts: no-restricted-imports 'node:fs/promises'",
  "src/ports.ts: no-restricted-imports '#src/features/layout/model/optimizer/state'",
  "src/profile-cli/spikes/probe.ts: no-restricted-imports '#src/features/layout/model/optimizer/state'",
  "src/server/main.ts: no-restricted-imports './routes'",
  'src/server/routes.ts: no-process-env',
  "src/server/routes.ts: no-restricted-imports '#src/features/review/model/banner'",
  "src/shared/random/probe.ts: no-restricted-imports '#src/features/schema/index'",
  "src/shared/random/probe.ts: no-restricted-imports '#src/ports'",
]

const reportSchema = z.object({
  diagnostics: z.array(
    z.object({ code: z.string(), message: z.string(), filename: z.string() }),
  ),
})

let root = ''

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'boundaries-')))
  copyFileSync('oxlint.config.ts', join(root, 'oxlint.config.ts'))
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'))
  for (const [path, lines] of Object.entries(probes)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), `${lines.join('\n')}\n`)
  }
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('import boundaries', () => {
  test('the real oxlint config reports exactly the boundary violations of the probe files', () => {
    const lint = Bun.spawnSync(
      [
        join(root, 'node_modules', '.bin', 'oxlint'),
        '--config',
        'oxlint.config.ts',
        '--format',
        'json',
        'src',
      ],
      { cwd: root },
    )
    const report = reportSchema.parse(JSON.parse(lint.stdout.toString()))
    const violations = report.diagnostics.flatMap(
      ({ code, message, filename }) => {
        const rule = /\((?<rule>[^)]+)\)$/.exec(code)?.groups?.['rule']
        if (rule === 'no-process-env') return [`${filename}: ${rule}`]
        if (rule !== 'no-restricted-imports') return []
        const specifier = /^'[^']+'/.exec(message)?.[0] ?? message
        return [`${filename}: ${rule} ${specifier}`]
      },
    )

    expect([...new Set(violations)].toSorted()).toStrictEqual(
      expectedViolations,
    )
  }, 60_000)

  test('the config lists every feature module and every runtime', () => {
    const features = readdirSync('src/features').toSorted()
    const runtimeDirs = readdirSync('src', { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .filter((entry) => existsSync(join('src', entry.name, 'main.ts')))
      .map((entry) => entry.name)
      .toSorted()

    expect(featureModules).toStrictEqual(features)
    expect(runtimes).toStrictEqual(runtimeDirs)
  })
})
