import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { match } from 'ts-pattern'

import { runBench } from '#src/features/bench/index'
import {
  countLayoutSteps,
  layoutDbmlFile,
  type LayoutFileDeps,
  type LayoutFileOutcome,
  optimizerConfig,
  parseRefinePasses,
  resolveSchemaPath,
  type RoutedDiagram,
  saveDiagram,
} from '#src/features/layout/index'
import { savePage, saveSvg } from '#src/features/render/index'

const usage = `Usage:
  bun run src/cli/main.ts layout <schema.dbml> [--relayout] [--layout-cache] [--seed N] [-o diagram.json] [--svg out.svg] [--html page.html]
  bun run src/cli/main.ts bench [--only a,b] [--stability a,b] [--scale 1] [--refine-passes 3] [--seed N] [-o out]`

const needsRelayoutExitCode = 3
const unsafeLayoutPathExitCode = 4

interface RunCommandInput {
  argv: string[]
  loadDeps: () => Promise<LayoutFileDeps>
  benchOutRoot: string
  layoutCacheDir: string
  cwd: string
}

export async function runCommand({
  argv,
  loadDeps,
  benchOutRoot,
  layoutCacheDir,
  cwd,
}: RunCommandInput) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      relayout: { type: 'boolean', default: false },
      'layout-cache': { type: 'boolean', default: false },
      seed: { type: 'string', default: '1' },
      svg: { type: 'string' },
      html: { type: 'string' },
      only: { type: 'string' },
      stability: { type: 'string', default: 'sakila,northwind' },
      scale: { type: 'string', default: '1' },
      'refine-passes': {
        type: 'string',
        default: String(optimizerConfig.maxRefinePasses),
      },
    },
  })
  const [command, schemaPath] = positionals
  const seed = Number(values.seed)

  return match(command)
    .with('layout', async () => {
      if (schemaPath === undefined) {
        console.error(usage)
        return 2
      }
      const deps = await loadDeps()
      const startedAt = performance.now()
      const { layoutPath, outcome } = await layoutDbmlFile(deps, {
        schemaPath: resolveSchemaPath({ cwd, path: schemaPath }),
        cacheDir: values['layout-cache'] ? layoutCacheDir : undefined,
        seed,
        relayout: values.relayout,
      })
      const ms = Math.round(performance.now() - startedAt)
      const report = reportOutcome({
        outcome,
        schemaPath,
        layoutPath,
        layoutCache: values['layout-cache'],
      })
      return match(report)
        .with({ kind: 'refused' }, ({ message, exitCode }) => {
          console.error(message)
          return exitCode
        })
        .with({ kind: 'diagram' }, async ({ diagram, summary }) => {
          if (values.out !== undefined)
            await saveDiagram(deps, { path: values.out, ...diagram })
          if (values.svg !== undefined)
            await saveSvg(deps, { path: values.svg, ...diagram })
          if (values.html !== undefined)
            await savePage(deps, { path: values.html, ...diagram })
          console.log({
            ...summary,
            layout: layoutPath,
            ms,
            score: Math.round(diagram.score),
            hard: diagram.metrics.hard,
            crossings: diagram.metrics.soft.crossings,
          })
          return 0
        })
        .exhaustive()
    })
    .with('bench', async () => {
      const refinePasses = parseRefinePasses(values['refine-passes'])
      if (refinePasses === undefined) {
        console.error(usage)
        return 2
      }
      const outDir = values.out ?? 'out'
      await runBench(await loadDeps(), {
        fixturesRoot: 'fixtures',
        outDir,
        allowedOutRoot: benchOutRoot,
        seed,
        only: values.only?.split(','),
        stabilityFixtures: values.stability
          .split(',')
          .filter((name) => name.length > 0),
        iterationScale: Number(values.scale),
        refinePasses,
      })
      console.log({
        written: ['index.html', 'metrics.html', 'metrics.md', 'keys.md']
          .map((file) => join(outDir, file))
          .join(', '),
      })
      return 0
    })
    .otherwise(() => {
      console.error(usage)
      return 2
    })
}

interface OutcomeSummary {
  outcome: string
  steps?: Record<string, number>
  reason?: string
}

type OutcomeReport =
  | { kind: 'diagram'; diagram: RoutedDiagram; summary: OutcomeSummary }
  | { kind: 'refused'; message: string; exitCode: number }

interface ReportOutcomeInput {
  outcome: LayoutFileOutcome
  schemaPath: string
  layoutPath: string
  layoutCache: boolean
}

function reportOutcome({
  outcome,
  schemaPath,
  layoutPath,
  layoutCache,
}: ReportOutcomeInput): OutcomeReport {
  const relayoutCommand = `bun run layout ${schemaPath}${layoutCache ? ' --layout-cache' : ''} --relayout`
  return match(outcome)
    .returnType<OutcomeReport>()
    .with({ kind: 'unchanged' }, ({ diagram }) => ({
      kind: 'diagram',
      diagram,
      summary: { outcome: 'unchanged' },
    }))
    .with({ kind: 'patched' }, ({ diagram, steps }) => ({
      kind: 'diagram',
      diagram,
      summary: {
        outcome: 'patched',
        steps: Object.fromEntries(
          Object.entries(countLayoutSteps(steps)).filter(([kind, count]) =>
            kind !== 'keep' ? count > 0 : false,
          ),
        ),
      },
    }))
    .with({ kind: 'laid-out' }, ({ diagram, start }) => ({
      kind: 'diagram',
      diagram,
      summary: { outcome: 'laid out from scratch', reason: start },
    }))
    .with({ kind: 'too-many-changes' }, ({ changedTables, tables }) => ({
      kind: 'refused',
      message: `${changedTables} of ${tables} tables changed, more than a third: the layout in ${layoutPath} is not patched. Run \`${relayoutCommand}\` for a full re-layout.`,
      exitCode: needsRelayoutExitCode,
    }))
    .with({ kind: 'invalid-layout-file' }, ({ reason }) => ({
      kind: 'refused',
      message: `${layoutPath} is not a layout file this version can read (${reason}). Run \`${relayoutCommand}\` to lay the schema out from scratch.`,
      exitCode: needsRelayoutExitCode,
    }))
    .with({ kind: 'unsafe-layout-path' }, ({ reason }) => ({
      kind: 'refused',
      message: `${layoutPath} ${reason}: the layout file is neither read nor written through it. Replace it with a regular file or pass --layout-cache.`,
      exitCode: unsafeLayoutPathExitCode,
    }))
    .exhaustive()
}
