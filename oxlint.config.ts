import { base, ignorePatterns, strict } from '@yoshintame/ox-config/oxlint'
import { defineConfig, type DummyRuleMap } from 'oxlint'

export const featureModules = [
  'bench',
  'layout',
  'profile',
  'render',
  'review',
  'schema',
]
export const runtimes = ['bench-cli', 'cli', 'profile-cli', 'server', 'worker']

const outOfFolder = {
  regex: '(^|/)\\.\\.(/|$)',
  message:
    'Do not import out of the folder with `..`: import other folders through the #src/* alias and their index.ts.',
}

const runtimeCode = {
  group: runtimes.map((runtime) => `#src/${runtime}/**`),
  message:
    'Entry points, composition roots and driving code are not imported by the code they wire.',
}

const adapters = {
  group: ['#src/adapters/**'],
  message:
    'Only composition roots import driven adapters; take the port as a dependency instead.',
}

const ports = {
  group: ['#src/ports'],
  message:
    'model is pure: it takes plain functions as input, not ports. Call the port from an operation.',
}

const operations = {
  group: ['#src/features/*/operations/**'],
  message: 'model does not import operations: move shared code to model.',
}

const nodeBuiltins = {
  group: ['node:*', 'node:*/**', 'bun', 'bun:*'],
  message:
    'ui code runs in the browser: it imports only model code that needs no Node or Bun API.',
}

interface GetModuleIndexOnlyInput {
  ownModule: string
  ownSegments: string[]
}

function getModuleIndexOnly(input?: GetModuleIndexOnlyInput) {
  return {
    group: [
      '#src/features/*/**',
      ...(input === undefined
        ? ['!#src/features/*/index']
        : [
            ...featureModules
              .filter((module) => module !== input.ownModule)
              .map((module) => `!#src/features/${module}/index`),
            ...input.ownSegments.map(
              (segment) => `!#src/features/${input.ownModule}/${segment}/**`,
            ),
          ]),
    ],
    message:
      'Import another module only through its index.ts; inside a module, model imports only model, operations import only model and neither imports the own index.ts.',
  }
}

function restrictImports(...patterns: object[]): DummyRuleMap {
  return { 'no-restricted-imports': ['error', { patterns }] }
}

export default defineConfig({
  extends: [base, strict],
  ignorePatterns,
  options: {
    typeCheck: true,
  },
  overrides: [
    {
      files: ['src/**/*.ts'],
      plugins: ['node'],
      rules: { 'node/no-process-env': 'error' },
    },
    {
      files: runtimes.map((runtime) => `src/${runtime}/root.ts`),
      plugins: ['node'],
      rules: { 'node/no-process-env': 'off' },
    },
    ...featureModules.flatMap((module) => [
      {
        files: [`src/features/${module}/*.ts`],
        rules: restrictImports(
          outOfFolder,
          getModuleIndexOnly({
            ownModule: module,
            ownSegments: ['model', 'operations'],
          }),
          adapters,
          runtimeCode,
        ),
      },
      {
        files: [`src/features/${module}/operations/**`],
        rules: restrictImports(
          outOfFolder,
          getModuleIndexOnly({ ownModule: module, ownSegments: ['model'] }),
          adapters,
          runtimeCode,
        ),
      },
      {
        files: [`src/features/${module}/ui/**`],
        rules: restrictImports(
          outOfFolder,
          getModuleIndexOnly({ ownModule: module, ownSegments: ['model'] }),
          adapters,
          runtimeCode,
          ports,
          operations,
          nodeBuiltins,
        ),
      },
      {
        files: [`src/features/${module}/model/**`],
        rules: restrictImports(
          outOfFolder,
          getModuleIndexOnly({ ownModule: module, ownSegments: ['model'] }),
          adapters,
          runtimeCode,
          ports,
          operations,
        ),
      },
    ]),
    {
      files: ['src/shared/**'],
      rules: restrictImports(
        outOfFolder,
        {
          group: ['#src/features/**', '#src/ports'],
          message: 'shared utilities know no domain.',
        },
        adapters,
        runtimeCode,
      ),
    },
    {
      files: ['src/ports.ts'],
      rules: restrictImports(
        outOfFolder,
        getModuleIndexOnly(),
        adapters,
        runtimeCode,
      ),
    },
    {
      files: ['src/adapters/**'],
      rules: restrictImports(outOfFolder, getModuleIndexOnly(), runtimeCode),
    },
    {
      files: runtimes.map((runtime) => `src/${runtime}/**`),
      rules: restrictImports(outOfFolder, getModuleIndexOnly()),
    },
    {
      files: runtimes.map((runtime) => `src/${runtime}/main.ts`),
      rules: restrictImports({
        group: ['**', '!./root'],
        message:
          'An entry point imports only the composition root of its runtime.',
      }),
    },
    {
      files: [
        'src/adapters/worker-pool/pool.ts',
        'src/worker/handle-requests.ts',
        'tests/fakes/flaky-worker.ts',
      ],
      rules: { 'unicorn/require-post-message-target-origin': 'off' },
    },
  ],
})
