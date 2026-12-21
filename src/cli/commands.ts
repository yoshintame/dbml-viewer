import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { match, P } from 'ts-pattern'

import { runBench } from '#src/features/bench/index'
import {
  layoutDbmlFile,
  type LayoutFileDeps,
  optimizerConfig,
  parseRefinePasses,
  resolveSchemaPath,
  saveDiagram,
} from '#src/features/layout/index'
import { savePage, saveSvg } from '#src/features/render/index'
import {
  getLoginUrl,
  type Health,
  type OpenResult,
  openSchema,
  parsePort,
  readServerState,
  type ReviewOutcome,
  type ServerControlDeps,
  serverTimings,
  stopServer,
  toReviewOutcome,
  UnverifiedReason,
} from '#src/features/review/index'

const usage = `Usage:
  dbml-viewer open <schema.dbml> [--layout-cache] [--relayout] [--port N]
  dbml-viewer server status|stop [--port N]
  dbml-viewer layout <schema.dbml> [--relayout] [--layout-cache] [--seed N] [-o diagram.json] [--svg out.svg] [--html page.html]`

const benchUsage = `
  bun run bench [--only a,b] [--stability a,b] [--scale 1] [--refine-passes 3] [--seed N] [-o out]`

const flagsUsage = `

  open              start the review server if needed, update the layout file, print the page URL with its login key
  --relayout        lay the schema out from scratch instead of patching the saved arrangement
  --layout-cache    keep the layout file in $XDG_CACHE_HOME/dbml-viewer, not as <schema>.layout.json next to the schema
  --port N          review server port (default 4527 or DBML_VIEWER_PORT)`

const benchUnavailable =
  'bench is a development command: run `bun run bench` in a dbml-viewer checkout, an installed copy has no fixtures.'

const needsRelayoutExitCode = 3
const unsafeLayoutPathExitCode = 4

interface ReviewCommandsInput {
  envPort: string | undefined
  logPath: string
  loadControl: (port: number) => ServerControlDeps
}

export interface BenchRoots {
  fixturesRoot: string
  outRoot: string
}

export interface RunCommandInput {
  argv: string[]
  loadDeps: () => Promise<LayoutFileDeps>
  bench: BenchRoots | undefined
  layoutCacheDir: string
  cwd: string
  review: ReviewCommandsInput
}

export async function runCommand({
  argv,
  loadDeps,
  bench,
  layoutCacheDir,
  cwd,
  review,
}: RunCommandInput) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      relayout: { type: 'boolean', default: false },
      'layout-cache': { type: 'boolean', default: false },
      seed: { type: 'string', default: '1' },
      port: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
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
  const port = parsePort(values.port ?? review.envPort)
  const usageText =
    (bench === undefined ? usage : usage + benchUsage) + flagsUsage
  if (values.help) {
    console.log(usageText)
    return 0
  }

  return match(command)
    .with('open', () =>
      match({ path: schemaPath, port })
        .with(
          { path: P.string, port: P.number },
          async ({ path, port: openPort }) => {
            const result = await openSchema(review.loadControl(openPort), {
              path: resolveSchemaPath({ cwd, path }),
              layoutCache: values['layout-cache'],
              relayout: values.relayout,
            })
            return reportOpen({
              result,
              schemaPath: path,
              port: openPort,
              logPath: review.logPath,
              layoutCache: values['layout-cache'],
            })
          },
        )
        .otherwise(() => {
          console.error(usageText)
          return 2
        }),
    )
    .with('server', async () => {
      if (port === undefined) {
        console.error(usageText)
        return 2
      }
      return match(schemaPath)
        .with('status', async () =>
          reportStatus({ deps: review.loadControl(port), port }),
        )
        .with('stop', async () =>
          reportStop({ deps: review.loadControl(port), port }),
        )
        .otherwise(() => {
          console.error(usageText)
          return 2
        })
    })
    .with('layout', async () => {
      if (schemaPath === undefined) {
        console.error(usageText)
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
        outcome: toReviewOutcome(outcome),
        command: OutcomeCommand.Layout,
        schemaPath,
        layoutPath,
        layoutCache: values['layout-cache'],
      })
      return match({ report, outcome })
        .with({ report: { kind: 'refused' } }, ({ report: refused }) => {
          console.error(refused.message)
          return refused.exitCode
        })
        .with(
          {
            report: { kind: 'delivered' },
            outcome: { kind: P.union('unchanged', 'patched', 'laid-out') },
          },
          async ({ report: { summary }, outcome: { diagram } }) => {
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
          },
        )
        .otherwise(() => {
          throw new Error(`A delivered ${outcome.kind} outcome has no diagram`)
        })
    })
    .with('bench', async () => {
      if (bench === undefined) {
        console.error(benchUnavailable)
        return 2
      }
      const refinePasses = parseRefinePasses(values['refine-passes'])
      if (refinePasses === undefined) {
        console.error(usageText)
        return 2
      }
      const outDir = values.out ?? 'out'
      await runBench(await loadDeps(), {
        fixturesRoot: bench.fixturesRoot,
        outDir,
        allowedOutRoot: bench.outRoot,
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
      console.error(usageText)
      return 2
    })
}

interface OutcomeSummary {
  outcome: string
  steps?: Record<string, number>
  reason?: string
}

enum OutcomeCommand {
  Layout = 'layout',
  Open = 'open',
}

type OutcomeReport =
  | { kind: 'delivered'; summary: OutcomeSummary }
  | { kind: 'refused'; message: string; exitCode: number }

interface ReportOutcomeInput {
  outcome: ReviewOutcome
  command: OutcomeCommand
  schemaPath: string
  layoutPath: string
  layoutCache: boolean
  refusalTail?: string
}

function reportOutcome({
  outcome,
  command,
  schemaPath,
  layoutPath,
  layoutCache,
  refusalTail,
}: ReportOutcomeInput): OutcomeReport {
  const relayoutCommand = `dbml-viewer ${command} ${schemaPath}${layoutCache ? ' --layout-cache' : ''} --relayout`
  const refuse = (message: string, exitCode: number): OutcomeReport => ({
    kind: 'refused',
    message: refusalTail === undefined ? message : `${message} ${refusalTail}`,
    exitCode,
  })
  return match(outcome)
    .returnType<OutcomeReport>()
    .with({ kind: 'unchanged' }, () => ({
      kind: 'delivered',
      summary: { outcome: 'unchanged' },
    }))
    .with({ kind: 'patched' }, ({ steps }) => ({
      kind: 'delivered',
      summary: { outcome: 'patched', steps },
    }))
    .with({ kind: 'laid-out' }, ({ start }) => ({
      kind: 'delivered',
      summary: { outcome: 'laid out from scratch', reason: start },
    }))
    .with({ kind: 'too-many-changes' }, ({ changedTables, tables }) =>
      refuse(
        `${changedTables} of ${tables} tables changed, more than a third: the layout in ${layoutPath} is not patched. Run \`${relayoutCommand}\` for a full re-layout.`,
        needsRelayoutExitCode,
      ),
    )
    .with({ kind: 'invalid-layout-file' }, ({ reason }) =>
      refuse(
        `${layoutPath} is not a layout file this version can read (${reason}). Run \`${relayoutCommand}\` to lay the schema out from scratch.`,
        needsRelayoutExitCode,
      ),
    )
    .with({ kind: 'unsafe-layout-path' }, ({ reason }) =>
      refuse(
        `${layoutPath} ${reason}: the layout file is neither read nor written through it. Replace it with a regular file or pass --layout-cache.`,
        unsafeLayoutPathExitCode,
      ),
    )
    .with({ kind: 'failed' }, ({ reason }) =>
      refuse(`${schemaPath} was not laid out: ${reason}.`, 1),
    )
    .exhaustive()
}

interface ReportOpenInput {
  result: OpenResult
  schemaPath: string
  port: number
  logPath: string
  layoutCache: boolean
}

function reportOpen({
  result,
  schemaPath,
  port,
  logPath,
  layoutCache,
}: ReportOpenInput) {
  return match(result)
    .with({ kind: 'opened' }, ({ outcome, url, layoutPath, started }) => {
      const report = reportOutcome({
        outcome,
        command: OutcomeCommand.Open,
        schemaPath,
        layoutPath: layoutPath ?? 'the layout file',
        layoutCache,
        refusalTail:
          'The page keeps the previous version, shows the reason and offers the next step.',
      })
      return match(report)
        .with({ kind: 'refused' }, ({ message, exitCode }) => {
          console.error(message)
          console.log({ url })
          return exitCode
        })
        .with({ kind: 'delivered' }, ({ summary }) => {
          console.log({
            ...summary,
            layout: layoutPath,
            url,
            server: started ? 'started' : 'running',
          })
          return 0
        })
        .exhaustive()
    })
    .with({ kind: 'rejected' }, ({ status, message }) => {
      console.error(
        `The review server refused ${schemaPath} (${status}): ${message}`,
      )
      return 2
    })
    .with({ kind: 'port-taken' }, () => {
      console.error(
        `Port ${port} is taken by a program that is not this dbml-viewer. Pass --port or set DBML_VIEWER_PORT.`,
      )
      return 1
    })
    .with({ kind: 'unverified' }, ({ health, reason }) => {
      console.error(describeUnverified({ health, reason, port }))
      return 1
    })
    .with({ kind: 'start-timeout' }, () => {
      console.error(
        `The review server did not answer on port ${port} within ${serverTimings.startTimeoutMs / 1000} s; see ${logPath}.`,
      )
      return 1
    })
    .with({ kind: 'stop-timeout' }, () => {
      console.error(
        `An older review server on port ${port} did not stop within ${serverTimings.stopTimeoutMs / 1000} s.`,
      )
      return 1
    })
    .exhaustive()
}

interface ReportServerInput {
  deps: ServerControlDeps
  port: number
}

async function reportStatus({ deps, port }: ReportServerInput) {
  return match(await readServerState(deps))
    .with(
      { kind: 'ours' },
      { kind: 'outdated' },
      ({ kind, health, secrets }) => {
        console.log({
          server: 'running',
          url: getLoginUrl({ port, path: '/', secret: secrets.secret }),
          version: health.version,
          pid: health.pid,
          ...(kind === 'outdated'
            ? {
                note: `older than this CLI (${deps.version}); the next open restarts it`,
              }
            : {}),
        })
        return 0
      },
    )
    .with({ kind: 'down' }, () => {
      console.log({ server: 'not running', port })
      return 1
    })
    .with({ kind: 'foreign' }, () => {
      console.error(
        `Port ${port} is taken by a program that is not this dbml-viewer.`,
      )
      return 1
    })
    .with({ kind: 'unverified' }, ({ health, reason }) => {
      console.log({
        server: 'running, not verifiable',
        version: health.version,
        pid: health.pid,
      })
      console.error(describeUnverified({ health, reason, port }))
      return 1
    })
    .exhaustive()
}

async function reportStop({ deps, port }: ReportServerInput) {
  return match(await stopServer(deps))
    .with({ kind: 'stopped' }, () => {
      console.log({ server: 'stopped', port })
      return 0
    })
    .with({ kind: 'not-running' }, () => {
      console.log({ server: 'not running', port })
      return 0
    })
    .with({ kind: 'foreign' }, () => {
      console.error(
        `Port ${port} is taken by a program that is not this dbml-viewer; nothing was stopped.`,
      )
      return 1
    })
    .with({ kind: 'unverified' }, ({ health, reason }) => {
      console.error(
        `${describeUnverified({ health, reason, port })} Nothing was stopped.`,
      )
      return 1
    })
    .with({ kind: 'stop-timeout' }, () => {
      console.error(
        `The review server on port ${port} did not stop within ${serverTimings.stopTimeoutMs / 1000} s.`,
      )
      return 1
    })
    .exhaustive()
}

interface DescribeUnverifiedInput {
  health: Health
  reason: UnverifiedReason
  port: number
}

function describeUnverified({ health, reason, port }: DescribeUnverifiedInput) {
  const cause = match(reason)
    .with(
      UnverifiedReason.NoSecrets,
      () =>
        `this CLI's state directory has no server-${port}.json for it (another XDG_STATE_HOME or --state-dir, or the state was deleted)`,
    )
    .with(
      UnverifiedReason.InvalidSecrets,
      () =>
        `server-${port}.json in this CLI's state directory is unreadable (the next server start rewrites it)`,
    )
    .with(
      UnverifiedReason.WrongProof,
      () =>
        `it cannot prove that it was started with this CLI's state directory (another XDG_STATE_HOME or --state-dir, or the state was replaced)`,
    )
    .exhaustive()
  return `A dbml-viewer ${health.version} server (pid ${health.pid}) answers on port ${port}, but ${cause}, so this CLI does not send it the token. Stop it with \`kill ${health.pid}\` or pass --port.`
}
