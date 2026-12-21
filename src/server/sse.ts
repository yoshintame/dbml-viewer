import { noop } from 'es-toolkit'

import {
  ReviewEvent,
  type SchemaPageState,
  serializePageState,
} from '#src/features/review/index'

interface CreateEventStreamInput {
  subscribe: (
    listener: (state: SchemaPageState) => void,
    isOpen: () => boolean,
  ) => () => void
  heartbeatMs: number
  signal: AbortSignal
}

export function createEventStream({
  subscribe,
  heartbeatMs,
  signal,
}: CreateEventStreamInput) {
  const encoder = new TextEncoder()
  let cleanup: () => void = noop
  let isClosed = false
  const isOpen = () => !isClosed

  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const send = (text: string) => {
        if (isClosed) return
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          cleanup()
        }
      }
      const unsubscribe = subscribe((state) => {
        send(
          `event: ${ReviewEvent.State}\ndata: ${serializePageState(state)}\n\n`,
        )
      }, isOpen)
      const heartbeat = setInterval(() => {
        send(': ping\n\n')
      }, heartbeatMs)
      cleanup = () => {
        if (isClosed) return
        isClosed = true
        clearInterval(heartbeat)
        unsubscribe()
        signal.removeEventListener('abort', cleanup)
      }
      signal.addEventListener('abort', cleanup)
      send('retry: 2000\n\n')
    },
    cancel: () => {
      cleanup()
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    },
  })
}
