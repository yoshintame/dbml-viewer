import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { runBench } from '#src/features/bench/index'
import {
  type LayoutFileDeps,
  optimizerConfig,
  parseRefinePasses,
} from '#src/features/layout/index'
import { tryParseArgs } from '#src/shared/args/index'

const usage = `Usage:
  bun run bench [--only a,b] [--stability a,b] [--scale 1] [--refine-passes 3] [--seed N] [-o out]`

export interface RunBenchCommandInput {
  argv: string[]
  loadDeps: () => Promise<LayoutFileDeps>
  fixturesRoot: string
  outRoot: string
  cwd: string
}

export async function runBenchCommand({
  argv,
  loadDeps,
  fixturesRoot,
  outRoot,
  cwd,
}: RunBenchCommandInput) {
  const parsed = tryParseArgs(() => parseBenchArgs(argv))
  if (parsed.kind === 'invalid') {
    console.error(`${parsed.message}\n\n${usage}`)
    return 2
  }
  const { values } = parsed.args
  if (values.help) {
    console.log(usage)
    return 0
  }
  const refinePasses = parseRefinePasses(values['refine-passes'])
  if (refinePasses === undefined) {
    console.error(usage)
    return 2
  }
  const outDir = values.out === undefined ? outRoot : resolve(cwd, values.out)
  const outcome = await runBench(await loadDeps(), {
    fixturesRoot,
    outDir,
    allowedOutRoot: outRoot,
    seed: Number(values.seed),
    only: values.only?.split(','),
    stabilityFixtures: values.stability
      .split(',')
      .filter((name) => name.length > 0),
    iterationScale: Number(values.scale),
    refinePasses,
  })
  if (outcome.kind === 'unknown-fixtures') {
    console.error(
      `Unknown fixture ${outcome.unknown.join(', ')} in --only. Available: ${outcome.available.join(', ')}`,
    )
    return 2
  }
  console.log({
    written: ['index.html', 'metrics.html', 'metrics.md', 'keys.md']
      .map((file) => join(outDir, file))
      .join(', '),
  })
  return 0
}

function parseBenchArgs(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      out: { type: 'string', short: 'o' },
      seed: { type: 'string', default: '1' },
      help: { type: 'boolean', short: 'h', default: false },
      only: { type: 'string' },
      stability: { type: 'string', default: 'sakila,northwind' },
      scale: { type: 'string', default: '1' },
      'refine-passes': {
        type: 'string',
        default: String(optimizerConfig.maxRefinePasses),
      },
    },
  })
}
