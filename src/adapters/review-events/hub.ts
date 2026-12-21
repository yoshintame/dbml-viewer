import type { ReviewEvent } from '#src/features/review/index'
import type { ReviewEvents } from '#src/ports'

type Listener = (event: ReviewEvent) => void

export function createReviewEventHub() {
  const listenersById = new Map<string, Set<Listener>>()

  function subscribe(id: string, listener: Listener) {
    const listeners = listenersById.get(id) ?? new Set<Listener>()
    listeners.add(listener)
    listenersById.set(id, listeners)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) listenersById.delete(id)
    }
  }

  return {
    publish: ({ id, event }) => {
      for (const listener of listenersById.get(id) ?? []) listener(event)
    },
    subscribe,
  } satisfies ReviewEvents & { subscribe: typeof subscribe }
}
