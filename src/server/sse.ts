import { noop } from 'es-toolkit'

import type { ReviewEvent } from '#src/features/review/index'

interface CreateEventStreamInput {
  subscribe: (listener: (event: ReviewEvent) => void) => () => void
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

  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          cleanup()
        }
      }
      const unsubscribe = subscribe((event) => {
        send(`event: ${event}\ndata: {}\n\n`)
      })
      const heartbeat = setInterval(() => {
        send(': ping\n\n')
      }, heartbeatMs)
      cleanup = () => {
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
