export interface KeyedQueue {
  run: <T>(key: string, task: () => Promise<T>) => Promise<T>
}

export function createKeyedQueue(): KeyedQueue {
  const tailsByKey = new Map<string, Promise<unknown>>()

  function run<T>(key: string, task: () => Promise<T>) {
    const previous = tailsByKey.get(key) ?? Promise.resolve()
    const result = previous.then(task)
    const tail = result.catch(() => undefined)
    tailsByKey.set(key, tail)
    void tail.then(() => {
      if (tailsByKey.get(key) === tail) tailsByKey.delete(key)
    })
    return result
  }

  return { run }
}
