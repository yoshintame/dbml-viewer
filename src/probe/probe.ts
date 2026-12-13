export interface ProbeEntry {
  calls: number
  ms: number
  maxMs: number
}

export interface ProbeSnapshot {
  spans: Record<string, ProbeEntry>
  counters: Record<string, number>
}

const entriesByName = new Map<string, ProbeEntry>()
const countersByName = new Map<string, number>()
let isEnabled = false

export function setProbeEnabled(enabled: boolean) {
  isEnabled = enabled
}

export function isProbeEnabled() {
  return isEnabled
}

export function measure<T>(name: string, run: () => T): T {
  if (!isEnabled) return run()
  const startedAt = performance.now()
  try {
    return run()
  } finally {
    recordProbe({ name, ms: performance.now() - startedAt })
  }
}

export async function measureAsync<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  if (!isEnabled) return run()
  const startedAt = performance.now()
  try {
    return await run()
  } finally {
    recordProbe({ name, ms: performance.now() - startedAt })
  }
}

interface RecordProbeInput {
  name: string
  ms: number
  calls?: number
}

export function recordProbe({ name, ms, calls = 1 }: RecordProbeInput) {
  if (!isEnabled) return
  const entry = entriesByName.get(name)
  if (entry === undefined) {
    entriesByName.set(name, { calls, ms, maxMs: ms })
    return
  }
  entry.calls += calls
  entry.ms += ms
  entry.maxMs = Math.max(entry.maxMs, ms)
}

interface CountProbeInput {
  name: string
  value: number
}

export function countProbe({ name, value }: CountProbeInput) {
  if (!isEnabled) return
  countersByName.set(name, (countersByName.get(name) ?? 0) + value)
}

export function resetProbe() {
  entriesByName.clear()
  countersByName.clear()
}

export function getProbeSnapshot(): ProbeSnapshot {
  return {
    spans: Object.fromEntries(
      [...entriesByName].map(([name, entry]) => [name, { ...entry }]),
    ),
    counters: Object.fromEntries(countersByName),
  }
}

export function mergeProbeSnapshot(snapshot: ProbeSnapshot) {
  if (!isEnabled) return
  for (const [name, value] of Object.entries(snapshot.counters))
    countProbe({ name, value })
  for (const [name, entry] of Object.entries(snapshot.spans)) {
    const existing = entriesByName.get(name)
    if (existing === undefined) {
      entriesByName.set(name, { ...entry })
      continue
    }
    existing.calls += entry.calls
    existing.ms += entry.ms
    existing.maxMs = Math.max(existing.maxMs, entry.maxMs)
  }
}
