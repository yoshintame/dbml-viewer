export interface Random {
  next: () => number
  int: (maxExclusive: number) => number
  pick: <T>(items: readonly T[]) => T
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0

  function next() {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }

  function int(maxExclusive: number) {
    return Math.floor(next() * maxExclusive)
  }

  function pick<T>(items: readonly T[]): T {
    const item = items[int(items.length)]
    if (item === undefined) throw new Error('Cannot pick from an empty list')
    return item
  }

  return { next, int, pick }
}

export function hashString(value: string) {
  let hash = 2166136261
  for (const char of value)
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619)
  return hash >>> 0
}

export function hashText(value: string) {
  let first = 0xdeadbeef
  let second = 0x41c6ce57
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    first = Math.imul(first ^ code, 2654435761)
    second = Math.imul(second ^ code, 1597334677)
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507)
  first ^= Math.imul(second ^ (second >>> 13), 3266489909)
  second = Math.imul(second ^ (second >>> 16), 2246822507)
  second ^= Math.imul(first ^ (first >>> 13), 3266489909)
  return [second >>> 0, first >>> 0]
    .map((part) => part.toString(16).padStart(8, '0'))
    .join('')
}
