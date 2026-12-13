import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { match } from 'ts-pattern'

import { runBench } from '#src/bench/index'
import {
  getPositionsFromLayoutFile,
  parseLayoutFile,
  toLayoutFile,
} from '#src/layout/index'
import {
  getDisplacement,
  optimizeLayout,
  optimizerConfig,
  parseRefinePasses,
} from '#src/optimizer/index'
import { renderSvg } from '#src/render/index'
import { loadAvoid } from '#src/routing/index'
import { parseDbml } from '#src/schema/index'

const usage = `Usage:
  bun run src/cli.ts layout <schema.dbml> [--prev layout.json] [--seed N] [--svg out.svg] -o layout.json
  bun run src/cli.ts bench [--only a,b] [--hola /path/to/hola-cli|none] [--stability a,b] [--scale 1] [--refine-passes 3] [--seed N] [-o out]`

if (import.meta.main) {
  const exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error)
    return 1
  })
  process.exit(exitCode)
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      prev: { type: 'string' },
      seed: { type: 'string', default: '1' },
      svg: { type: 'string' },
      only: { type: 'string' },
      hola: { type: 'string' },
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
      if (schemaPath === undefined || values.out === undefined) {
        console.error(usage)
        return 2
      }
      const avoid = await loadAvoid()
      const name =
        schemaPath
          .split('/')
          .at(-1)
          ?.replace(/\.dbml$/, '') ?? 'schema'
      const schema = parseDbml({
        name,
        source: await Bun.file(schemaPath).text(),
      })
      const previous =
        values.prev === undefined
          ? undefined
          : getPositionsFromLayoutFile(
              parseLayoutFile(await Bun.file(values.prev).text()),
            )
      const result = await optimizeLayout({ schema, avoid, seed, previous })
      const laidOutSchema = { ...schema, clusters: result.clusters }
      await Bun.write(
        values.out,
        `${JSON.stringify(toLayoutFile({ schema: laidOutSchema, positions: result.positions, edges: result.edges }), null, 2)}\n`,
      )
      if (values.svg !== undefined)
        await Bun.write(
          values.svg,
          renderSvg({
            schema: laidOutSchema,
            positions: result.positions,
            edges: result.edges,
          }),
        )
      const displacement =
        previous === undefined
          ? undefined
          : getDisplacement({ previous, next: result.positions })
      console.log({
        score: Math.round(result.score.total),
        hard: result.metrics.hard,
        crossings: result.metrics.soft.crossings,
        runtimeMs: Math.round(result.runtimeMs),
        movedTables: displacement?.movedTables,
        meanDisplacement:
          displacement === undefined
            ? undefined
            : Math.round(displacement.meanDistance),
      })
      return 0
    })
    .with('bench', async () => {
      const refinePasses = parseRefinePasses(values['refine-passes'])
      if (refinePasses === undefined) {
        console.error(usage)
        return 2
      }
      const outDir = values.out ?? 'out'
      await runBench({
        fixturesRoot: 'fixtures',
        outDir,
        avoid: await loadAvoid(),
        seed,
        only: values.only?.split(','),
        holaPath:
          values.hola === 'none'
            ? undefined
            : (values.hola ??
              process.env['HOLA_CLI'] ??
              (await findLocalHola())),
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

async function findLocalHola() {
  const localPath = '.cache/hola/hola-cli'
  return (await Bun.file(localPath).exists()) ? localPath : undefined
}
