import { relative } from 'node:path'

import { z } from 'zod'

const cpuProfileSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.number(),
      callFrame: z.object({
        functionName: z.string(),
        url: z.string(),
        lineNumber: z.number(),
      }),
      children: z.array(z.number()).optional(),
    }),
  ),
  samples: z.array(z.number()),
  timeDeltas: z.array(z.number()),
})

interface FunctionTime {
  name: string
  selfMs: number
  totalMs: number
}

interface SummarizeCpuProfileInput {
  source: string
  limit: number
}

export function summarizeCpuProfile({
  source,
  limit,
}: SummarizeCpuProfileInput) {
  const profile = cpuProfileSchema.parse(JSON.parse(source))
  const parentById = new Map<number, number>()
  for (const node of profile.nodes)
    for (const child of node.children ?? []) parentById.set(child, node.id)
  const keyById = new Map(
    profile.nodes.map((node) => [node.id, getFunctionKey(node.callFrame)]),
  )
  const selfByKey = new Map<string, number>()
  const totalByKey = new Map<string, number>()
  let sampledMs = 0

  profile.samples.forEach((nodeId, index) => {
    const ms = (profile.timeDeltas[index] ?? 0) / 1000
    sampledMs += ms
    const key = keyById.get(nodeId) ?? '?'
    selfByKey.set(key, (selfByKey.get(key) ?? 0) + ms)
    const seen = new Set<string>()
    for (
      let current: number | undefined = nodeId;
      current !== undefined;
      current = parentById.get(current)
    ) {
      const ancestorKey = keyById.get(current) ?? '?'
      if (seen.has(ancestorKey)) continue
      seen.add(ancestorKey)
      totalByKey.set(ancestorKey, (totalByKey.get(ancestorKey) ?? 0) + ms)
    }
  })

  const functions: FunctionTime[] = [...selfByKey.keys()].map((name) => ({
    name,
    selfMs: selfByKey.get(name) ?? 0,
    totalMs: totalByKey.get(name) ?? 0,
  }))
  const inclusive = [...totalByKey]
    .map(([name, totalMs]) => ({
      name,
      selfMs: selfByKey.get(name) ?? 0,
      totalMs,
    }))
    .filter(({ name }) => !isRootFrame(name))

  const wasmMs = functions
    .filter(({ name }) => name.includes('wasm-function'))
    .reduce((sum, { selfMs }) => sum + selfMs, 0)

  return {
    sampledMs,
    wasmMs,
    bySelf: functions.toSorted((a, b) => b.selfMs - a.selfMs).slice(0, limit),
    byTotal: inclusive
      .toSorted((a, b) => b.totalMs - a.totalMs)
      .slice(0, limit),
  }
}

interface CallFrame {
  functionName: string
  url: string
  lineNumber: number
}

function getFunctionKey({ functionName, url, lineNumber }: CallFrame) {
  const file =
    url.length === 0 ? '' : relative(process.cwd(), url.replace('file://', ''))
  const name = functionName.length === 0 ? '(anonymous)' : functionName
  return file.length === 0 ? name : `${name} ${file}:${lineNumber + 1}`
}

function isRootFrame(name: string) {
  return ['(root)', '(program)', '(idle)'].includes(name)
}

interface RenderCpuSummaryInput {
  title: string
  summary: ReturnType<typeof summarizeCpuProfile>
}

export function renderCpuSummary({ title, summary }: RenderCpuSummaryInput) {
  const table = (rows: FunctionTime[]) => [
    '| Function | Self ms | Self % | Total ms | Total % |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows.map(
      (row) =>
        `| \`${row.name}\` | ${Math.round(row.selfMs)} | ${percent(row.selfMs, summary.sampledMs)} | ${Math.round(row.totalMs)} | ${percent(row.totalMs, summary.sampledMs)} |`,
    ),
  ]
  return [
    `## CPU profile: ${title}`,
    '',
    `Sampled ${Math.round(summary.sampledMs)} ms on the main thread; ${Math.round(summary.wasmMs)} ms (${percent(summary.wasmMs, summary.sampledMs)}%) self time inside WASM functions (libavoid-js), the rest in JS.`,
    '',
    '### By self time',
    '',
    ...table(summary.bySelf),
    '',
    '### By inclusive time',
    '',
    ...table(summary.byTotal),
  ].join('\n')
}

function percent(part: number, whole: number) {
  return ((part / Math.max(1, whole)) * 100).toFixed(1)
}
