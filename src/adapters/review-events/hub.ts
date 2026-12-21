import type { SchemaPageState } from '#src/features/review/index'
import type { ReviewEvents } from '#src/ports'

type Listener = (state: SchemaPageState) => void

export function createReviewEventHub() {
  const listenersById = new Map<string, Set<Listener>>()

  function subscribe(id: string, listener: Listener) {
    const listeners = listenersById.get(id) ?? new Set<Listener>()
    listeners.add(listener)
    listenersById.set(id, listeners)
    let isSubscribed = true
    return () => {
      if (!isSubscribed) return
      isSubscribed = false
      const current = listenersById.get(id)
      if (current === undefined) return
      current.delete(listener)
      if (current.size === 0) listenersById.delete(id)
    }
  }

  return {
    publish: ({ id, state }) => {
      for (const listener of listenersById.get(id) ?? []) listener(state)
    },
    subscribe,
  } satisfies ReviewEvents & { subscribe: typeof subscribe }
}
