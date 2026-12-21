import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from 'bun:test'

import { runCommand, type RunCommandInput } from '#src/cli/commands'
import type { LayoutFileDeps } from '#src/features/layout/index'
import {
  getHealthProof,
  type ReviewOutcome,
  type ServerControlDeps,
} from '#src/features/review/index'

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

function runInstalled(argv: string[]) {
  return runCommand({
    ...createInput(argv, { kind: 'unchanged' }),
    bench: undefined,
  })
}

function createInput(argv: string[], outcome: ReviewOutcome): RunCommandInput {
  return {
    argv,
    loadDeps: () => Promise.resolve(createLayoutDeps()),
    bench: { fixturesRoot: '/fixtures', outRoot: '/out' },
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
        '/work/a.layout.json is not a layout file this version can read (bad version). Run `dbml-viewer layout a.dbml --relayout` to lay the schema out from scratch.',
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
        '/work/a.layout.json is not a layout file this version can read (bad version). Run `dbml-viewer open a.dbml --relayout` to lay the schema out from scratch. The page keeps the previous version, shows the reason and offers the next step.',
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

  test('help prints the usage with the open flags, and bench outside a checkout names the checkout', async () => {
    expect(await runInstalled(['open', '--help'])).toBe(0)
    const help = String(logs.mock.calls[0]?.[0])
    for (const flag of ['--layout-cache', '--relayout', '--port N'])
      expect(help).toContain(flag)
    expect(help).not.toContain('bench')

    expect(await runInstalled(['bench'])).toBe(2)
    expect(errors.mock.calls).toStrictEqual([
      [
        'bench is a development command: run `bun run bench` in a dbml-viewer checkout, an installed copy has no fixtures.',
      ],
    ])

    logs.mockClear()
    expect(await run(['-h'])).toBe(0)
    expect(String(logs.mock.calls[0]?.[0])).toContain('bun run bench')
  })
})
