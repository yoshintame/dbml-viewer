import type { Positions } from '#src/geometry/index'
import { getTableHeight, getTableWidth } from '#src/geometry/index'
import type { Schema } from '#src/schema/index'

interface LayoutWithHolaInput {
  schema: Schema
  binaryPath: string
  args?: string[]
}

export async function layoutWithHola({
  schema,
  binaryPath,
  args = [],
}: LayoutWithHolaInput): Promise<Positions> {
  const indexByTable = new Map(
    schema.tables.map((table, index) => [table.id, index]),
  )
  const edgeKeys = new Set<string>()
  for (const ref of schema.refs) {
    const source = indexByTable.get(ref.source.tableId)
    const target = indexByTable.get(ref.target.tableId)
    if (source === undefined || target === undefined) continue
    if (source === target) continue
    edgeKeys.add(`${Math.min(source, target)} ${Math.max(source, target)}`)
  }

  const input = [
    ...schema.tables.map(
      (table, index) =>
        `N ${index} ${getTableWidth(table)} ${getTableHeight(table)}`,
    ),
    ...[...edgeKeys].map((key) => `E ${key}`),
  ].join('\n')

  const process = Bun.spawn([binaryPath, ...args], {
    stdin: new TextEncoder().encode(`${input}\n`),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [output, errors, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ])
  if (exitCode !== 0)
    throw new Error(
      `HOLA failed with exit code ${exitCode}: ${errors.slice(0, 500)}`,
    )

  const centerByIndex = new Map(
    output
      .split('\n')
      .map((line) => line.trim().split(/\s+/).map(Number))
      .filter((values) =>
        values.length === 3
          ? values.every((value) => Number.isFinite(value))
          : false,
      )
      .map(([index = 0, x = 0, y = 0]) => [index, { x, y }] as const),
  )

  return new Map(
    schema.tables.map((table, index) => {
      const center = centerByIndex.get(index)
      if (center === undefined)
        throw new Error(`HOLA returned no position for ${table.id}`)
      return [
        table.id,
        {
          x: center.x - getTableWidth(table) / 2,
          y: center.y - getTableHeight(table) / 2,
        },
      ]
    }),
  )
}
