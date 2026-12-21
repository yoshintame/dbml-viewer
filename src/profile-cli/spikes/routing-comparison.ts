import type { Avoid } from 'libavoid-js'
import { z } from 'zod'

import { type RoutingScene, timeWasmRouting } from './scene'

const nativeBinaryLabel = '.cache/libavoid/route-scene'

const nativeTimingSchema = z.object({
  repeat: z.number(),
  setupMs: z.number(),
  processMs: z.number(),
  readMs: z.number(),
  deleteMs: z.number(),
  points: z.number(),
})

interface RoutingRow {
  engine: string
  setupMs: number
  processMs: number
  readMs: number
  deleteMs: number
  points: number
}

interface CompareRoutingInput {
  name: string
  scene: RoutingScene
  scenePath: string
  avoid: Avoid
  repeat: number
  nativeBinaryPath: string
}

export async function compareRouting({
  name,
  scene,
  scenePath,
  avoid,
  repeat,
  nativeBinaryPath,
}: CompareRoutingInput) {
  const hasNative = await Bun.file(nativeBinaryPath).exists()
  const rows: RoutingRow[] = []

  for (const nudgeCommonEndPoint of [false, true]) {
    const pass = nudgeCommonEndPoint ? 'nudged pass' : 'bundled pass'
    timeWasmRouting({ avoid, scene, repeat: 2, nudgeCommonEndPoint })
    const wasm = timeWasmRouting({ avoid, scene, repeat, nudgeCommonEndPoint })
    rows.push({
      engine: `WASM libavoid-js, ${pass}`,
      setupMs: getMean(wasm.setupMs),
      processMs: getMean(wasm.processMs),
      readMs: getMean(wasm.readMs),
      deleteMs: getMean(wasm.deleteMs),
      points: wasm.points,
    })
    if (hasNative) {
      const native = await runNative({
        nativeBinaryPath,
        scenePath,
        repeat,
        nudgeCommonEndPoint,
      })
      rows.push({ engine: `native clang -O2, ${pass}`, ...native })
    }
  }

  return [
    `# libavoid routing: WASM vs native, ${name}`,
    '',
    `${scene.rects.length} shapes, ${scene.pins.length} pins, ${scene.connectors.length} connectors; mean of ${repeat} runs after 2 warm-up runs (WASM). Native: ${hasNative ? `\`${nativeBinaryLabel}\` built by \`tools/libavoid-bench/build.sh\`` : 'not built'}.`,
    '',
    '| Engine | Setup ms | processTransaction ms | Read routes ms | Delete ms | Total ms | Route points |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map(
      (row) =>
        `| ${row.engine} | ${row.setupMs.toFixed(2)} | ${row.processMs.toFixed(2)} | ${row.readMs.toFixed(2)} | ${row.deleteMs.toFixed(2)} | ${(row.setupMs + row.processMs + row.readMs + row.deleteMs).toFixed(2)} | ${row.points} |`,
    ),
  ].join('\n')
}

interface RunNativeInput {
  nativeBinaryPath: string
  scenePath: string
  repeat: number
  nudgeCommonEndPoint: boolean
}

async function runNative({
  nativeBinaryPath,
  scenePath,
  repeat,
  nudgeCommonEndPoint,
}: RunNativeInput) {
  const child = Bun.spawn(
    [
      nativeBinaryPath,
      scenePath,
      String(repeat),
      nudgeCommonEndPoint ? '1' : '0',
    ],
    { stdout: 'pipe', stderr: 'inherit' },
  )
  const output = await new Response(child.stdout).text()
  await child.exited
  const timing = nativeTimingSchema.parse(JSON.parse(output))
  return {
    setupMs: timing.setupMs,
    processMs: timing.processMs,
    readMs: timing.readMs,
    deleteMs: timing.deleteMs,
    points: timing.points,
  }
}

function getMean(values: number[]) {
  return (
    values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length)
  )
}
