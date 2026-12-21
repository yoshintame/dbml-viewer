import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { runCommand, type RunCommandInput } from '#src/cli/commands'
import { getCliInvocation, getGlobalInstallDirs } from '#src/cli/invocation'
import type { LayoutFileDeps } from '#src/features/layout/index'
import {
  getHealthProof,
  type ReviewOutcome,
  type ServerControlDeps,
} from '#src/features/review/index'
import { quoteShellArgument } from '#src/shared/shell/index'

import { unexpected } from './review-support'

const secrets = { token: 't'.repeat(43), secret: 's'.repeat(43) }
const nonce = 'nonce-0123456789abcdef'

const errors = spyOn(console, 'error')
const logs = spyOn(console, 'log')

beforeEach(() => {
  errors.mockImplementation(() => undefined)
  logs.mockImplementation(() => undefined)
})

afterEach(() => {
  errors.mockReset()
  logs.mockReset()
})

afterAll(() => {
  errors.mockRestore()
  logs.mockRestore()
})

function createLayoutDeps(): LayoutFileDeps {
  return {
    router: {
      routeEdges: () => {
        throw new Error('not expected')
      },
    },
    startLayouts: { layered: unexpected, stress: unexpected },
    pool: {
      runSeedJobs: unexpected,
      evaluateStates: unexpected,
      evaluatePositions: unexpected,
    },
    store: {
      readSchemaSource: () => Promise.resolve('Table a { id int }'),
      readSavedLayout: () =>
        Promise.resolve({ kind: 'invalid', reason: 'bad version' }),
      writeSavedLayout: unexpected,
      readDiagram: unexpected,
      writeDiagram: unexpected,
      writeSvg: unexpected,
      writePage: unexpected,
    },
  }
}

function createControl(outcome: ReviewOutcome): ServerControlDeps {
  return {
    server: {
      health: () =>
        Promise.resolve({
          kind: 'up',
          health: {
            name: 'dbml-viewer',
            version: '1',
            pid: 7,
            proof: getHealthProof({ secret: secrets.secret, nonce }),
          },
        }),
      register: () =>
        Promise.resolve({
          kind: 'ok',
          value: {
            id: 'a-1',
            url: 'http://localhost:4527/s/a-1?key=k',
            layoutPath: '/work/a.layout.json',
            outcome,
          },
        }),
      shutdown: unexpected,
    },
    process: { start: () => undefined },
    secrets: { read: () => Promise.resolve({ kind: 'found', secrets }) },
    sleep: () => Promise.resolve(),
    createNonce: () => nonce,
    version: '1',
  }
}

function run(argv: string[], outcome: ReviewOutcome = { kind: 'unchanged' }) {
  return runCommand(createInput(argv, outcome))
}

function createInput(argv: string[], outcome: ReviewOutcome): RunCommandInput {
  return {
    argv,
    loadDeps: () => Promise.resolve(createLayoutDeps()),
    invocation: (command) => `dbml-viewer ${command}`,
    layoutCacheDir: '/cache',
    cwd: '/work',
    review: {
      envPort: undefined,
      logPath: '/state/server.log',
      loadControl: () => createControl(outcome),
    },
  }
}

describe('CLI outcome report', () => {
  test('layout and open report a refusal with the same text, each naming its own command', async () => {
    expect(await run(['layout', 'a.dbml'])).toBe(3)
    expect(errors.mock.calls).toStrictEqual([
      [
        '/work/a.layout.json is not a layout file this version can read (bad version). Run `dbml-viewer layout /work/a.dbml --relayout` to lay the schema out from scratch.',
      ],
    ])
    errors.mockClear()

    expect(
      await run(['open', 'a.dbml'], {
        kind: 'invalid-layout-file',
        reason: 'bad version',
      }),
    ).toBe(3)
    expect(errors.mock.calls).toStrictEqual([
      [
        '/work/a.layout.json is not a layout file this version can read (bad version). Run `dbml-viewer open /work/a.dbml --relayout` to lay the schema out from scratch. The page keeps the previous version, shows the reason and offers the next step.',
      ],
    ])
    expect(logs.mock.calls).toStrictEqual([
      [{ url: 'http://localhost:4527/s/a-1?key=k' }],
    ])
  })

  test('open prints a delivered outcome with the page URL and the exit codes follow the refusal', async () => {
    expect(
      await run(['open', 'a.dbml'], {
        kind: 'patched',
        steps: { insert: 1 },
      }),
    ).toBe(0)
    expect(logs.mock.calls).toStrictEqual([
      [
        {
          outcome: 'patched',
          steps: { insert: 1 },
          layout: '/work/a.layout.json',
          url: 'http://localhost:4527/s/a-1?key=k',
          server: 'running',
        },
      ],
    ])
    expect(
      await run(['open', 'a.dbml'], {
        kind: 'too-many-changes',
        changedTables: 4,
        tables: 9,
      }),
    ).toBe(3)
    expect(
      await run(['open', 'a.dbml'], {
        kind: 'unsafe-layout-path',
        reason: 'is a symbolic link',
      }),
    ).toBe(4)
    expect(
      await run(['open', 'a.dbml'], { kind: 'failed', reason: '1:1 oops' }),
    ).toBe(1)
    expect(errors.mock.calls.at(-1)).toStrictEqual([
      'a.dbml was not laid out: 1:1 oops. The page keeps the previous version, shows the reason and offers the next step.',
    ])
  })

  test('the relayout hint quotes the absolute schema path as one shell argument and repeats --layout-cache and --port', async () => {
    expect(
      await run(
        ['open', "my dir/it's.dbml", '--layout-cache', '--port', '4600'],
        { kind: 'too-many-changes', changedTables: 4, tables: 9 },
      ),
    ).toBe(3)
    expect(String(errors.mock.calls[0]?.[0])).toContain(
      "Run `dbml-viewer open '/work/my dir/it'\\''s.dbml' --layout-cache --port 4600 --relayout` for a full re-layout.",
    )
  })

  test('a schema path that starts with a dash reaches the relayout hint as an absolute path, not a flag', async () => {
    expect(
      await run(['open', '--', '-shop.dbml'], {
        kind: 'too-many-changes',
        changedTables: 4,
        tables: 9,
      }),
    ).toBe(3)
    expect(String(errors.mock.calls[0]?.[0])).toContain(
      'Run `dbml-viewer open /work/-shop.dbml --relayout` for a full re-layout.',
    )
    errors.mockClear()

    expect(await run(['layout', '--', '../-shop.dbml'])).toBe(3)
    expect(String(errors.mock.calls[0]?.[0])).toContain(
      'Run `dbml-viewer layout /-shop.dbml --relayout`',
    )
  })

  test('help prints the usage with the open flags and no bench', async () => {
    expect(await run(['open', '--help'])).toBe(0)
    const help = String(logs.mock.calls[0]?.[0])
    for (const flag of ['--layout-cache', '--relayout', '--port N'])
      expect(help).toContain(flag)
    expect(help).not.toContain('bench')
  })

  test('an unknown command or flag prints the message and the usage and exits 2', async () => {
    for (const [command, ...rest] of [
      ['bench'],
      ['bench', '--help'],
      ['nope', '-h'],
    ] as const) {
      errors.mockClear()
      expect(await run([command, ...rest])).toBe(2)
      expect(String(errors.mock.calls[0]?.[0])).toStartWith(
        `Unknown command \`${command}\`.\n\nUsage:`,
      )
    }
    errors.mockClear()
    expect(await run(['open', 'a.dbml', '--nope'])).toBe(2)
    expect(String(errors.mock.calls[0]?.[0])).toStartWith(
      "Unknown option '--nope'",
    )
    expect(String(errors.mock.calls[0]?.[0])).toContain('Usage:')
    errors.mockClear()
    expect(await run(['open', 'a.dbml', '--port'])).toBe(2)
    expect(String(errors.mock.calls[0]?.[0])).toContain('argument missing')
    expect(logs.mock.calls).toStrictEqual([])
  })
})

describe('CLI invocation in hints', () => {
  const globalInstallDirs = getGlobalInstallDirs({ env: {}, home: '/home/u' })

  function invoke(entryPath: string, packageScript?: string) {
    return getCliInvocation({ entryPath, packageScript, globalInstallDirs })
  }

  test('a global mise or bun install names dbml-viewer, a package script names bun run, anything else the entry file', () => {
    expect(
      invoke(
        '/home/u/.bun/install/global/node_modules/@yoshintame/dbml-viewer/src/cli/main.ts',
        'open',
      )('open'),
    ).toBe('dbml-viewer open')
    expect(
      invoke(
        '/home/u/.local/share/mise/installs/npm-yoshintame-dbml-viewer/0.1.0/node_modules/@yoshintame/dbml-viewer/src/cli/main.ts',
      )('open'),
    ).toBe('dbml-viewer open')
    expect(
      invoke('/work/dbml-viewer/src/cli/main.ts', 'layout')('layout'),
    ).toBe('bun run layout')
    expect(invoke('/work/my checkout/src/cli/main.ts')('open')).toBe(
      "bun '/work/my checkout/src/cli/main.ts' open",
    )
  })

  test('a bunx run or a project dependency is not on PATH, so the hint runs its entry file with bun', () => {
    for (const entryPath of [
      '/private/var/folders/x/T/bunx-501-@yoshintame/dbml-viewer@latest/node_modules/@yoshintame/dbml-viewer/src/cli/main.ts',
      '/work/app/node_modules/@yoshintame/dbml-viewer/src/cli/main.ts',
      '/home/u/.local/share/mise/installs/bun/1.3.0/node_modules/@yoshintame/dbml-viewer/src/cli/main.ts',
      '/home/u/.bun/install/cache/@yoshintame/dbml-viewer@0.1.0/src/cli/main.ts',
    ])
      expect(invoke(entryPath)('open')).toBe(
        `bun ${quoteShellArgument(entryPath)} open`,
      )
  })

  test('a global install is recognized through symlinked install folders and a symlinked entry', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'cli-invocation-')))
    try {
      const packageDir = join(
        'install',
        'global',
        'node_modules',
        '@yoshintame',
        'dbml-viewer',
      )
      const realEntry = join(root, 'opt-bun', packageDir, 'src/cli/main.ts')
      mkdirSync(dirname(realEntry), { recursive: true })
      writeFileSync(realEntry, '')
      mkdirSync(join(root, 'home'))
      symlinkSync(join(root, 'opt-bun'), join(root, 'home', '.bun'))
      symlinkSync(realEntry, join(root, 'main.ts'))
      const symlinkedDirs = getGlobalInstallDirs({
        env: {},
        home: join(root, 'home'),
      })
      const realDirs = getGlobalInstallDirs({
        env: { BUN_INSTALL: join(root, 'opt-bun') },
        home: join(root, 'missing-home'),
      })

      for (const [entryPath, dirs] of [
        [realEntry, symlinkedDirs],
        [join(root, 'home', '.bun', packageDir, 'src/cli/main.ts'), realDirs],
        [join(root, 'main.ts'), realDirs],
      ] as const)
        expect(
          getCliInvocation({
            entryPath,
            packageScript: undefined,
            globalInstallDirs: dirs,
          })('open'),
        ).toBe('dbml-viewer open')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('the global install folders follow MISE_DATA_DIR, XDG_DATA_HOME and BUN_INSTALL', () => {
    expect(globalInstallDirs).toStrictEqual({
      miseInstalls: '/home/u/.local/share/mise/installs',
      bunGlobal: '/home/u/.bun/install/global',
    })
    expect(
      getGlobalInstallDirs({
        env: { XDG_DATA_HOME: '/data', BUN_INSTALL: '/opt/bun' },
        home: '/home/u',
      }),
    ).toStrictEqual({
      miseInstalls: '/data/mise/installs',
      bunGlobal: '/opt/bun/install/global',
    })
    expect(
      getGlobalInstallDirs({
        env: { XDG_DATA_HOME: '/data', MISE_DATA_DIR: '/mise' },
        home: '/home/u',
      }).miseInstalls,
    ).toBe('/mise/installs')
  })

  test('a quoted argument reads back unchanged through sh', () => {
    for (const value of ["it's a.dbml", "''", '$HOME `x` "y"', 'a.dbml', ''])
      expect(
        Bun.spawnSync([
          'sh',
          '-c',
          `printf %s ${quoteShellArgument(value)}`,
        ]).stdout.toString(),
      ).toBe(value)
  })
})
