import { describe, expect, test } from 'bun:test'

import {
  getPortsByEdge,
  getRouteLayout,
  getSegments,
  getTableRects,
  haveCommonPort,
  layoutSchema,
  type Positions,
  type RoutedEdge,
  routeManhattan,
  routingConfig,
} from '#src/features/layout/index'
import { parseDbml, type Schema } from '#src/features/schema/index'

import { loadTestDeps } from './deps'
import { sakilaLayout } from './support'

const zoneHalfHeight = 8

async function loadFixture(name: string) {
  return parseDbml({
    name,
    source: await Bun.file(`fixtures/public/${name}.dbml`).text(),
  })
}

interface StubCheckInput {
  schema: Schema
  positions: Positions
  edges: RoutedEdge[]
}

function getStubFaults({ schema, positions, edges }: StubCheckInput) {
  const rects = [...getTableRects({ schema, positions }).values()]
  const portsByEdge = getPortsByEdge({ schema, edges })
  const segmentsByEdge = edges.map((edge) => getSegments(edge.points))
  const faults: string[] = []

  edges.forEach((edge, edgeIndex) => {
    const ends = [
      [edge.points[0], edge.points[1]],
      [edge.points.at(-1), edge.points.at(-2)],
    ]
    for (const [port, next] of ends) {
      if (port === undefined || next === undefined) continue
      const isStraightEdge = edge.points.length === 2
      const run = Math.abs(next.x - port.x)
      const isOnSide = rects.some((rect) =>
        [rect.x, rect.x + rect.width].includes(port.x),
      )
      if (!isOnSide) faults.push(`${edge.refId} ends off a table side`)
      if (next.y !== port.y) faults.push(`${edge.refId} leaves its row`)
      if (isStraightEdge ? false : run < routingConfig.stubLength - 1)
        faults.push(`${edge.refId} has a ${run} px stub`)
      const low = Math.min(
        port.x,
        port.x + Math.sign(next.x - port.x) * routingConfig.stubLength,
      )
      const high = low + routingConfig.stubLength
      segmentsByEdge.forEach((segments, otherIndex) => {
        if (otherIndex === edgeIndex) return
        if (haveCommonPort(portsByEdge[edgeIndex], portsByEdge[otherIndex]))
          return
        const intrudes = segments.some(({ a, b }) =>
          [
            Math.max(a.x, b.x) > low + 0.5,
            Math.min(a.x, b.x) < high - 0.5,
            Math.max(a.y, b.y) >= port.y - zoneHalfHeight,
            Math.min(a.y, b.y) <= port.y + zoneHalfHeight,
          ].every(Boolean),
        )
        if (intrudes)
          faults.push(
            `${edges[otherIndex]?.refId ?? otherIndex} runs in the stub zone of ${edge.refId}`,
          )
      })
    }
  })
  return faults
}

describe('minimum straight stubs at table ports', () => {
  test('libavoid routes leave every row straight for the stub length and keep foreign edges out of the stub zones', async () => {
    const schema = await loadFixture('sakila')
    const { router } = await loadTestDeps()
    const route = getRouteLayout({ routeEdges: router.routeEdges })
    const edges = route({ schema, positions: sakilaLayout })

    expect(getStubFaults({ schema, positions: sakilaLayout, edges })).toEqual(
      [],
    )
  }, 30_000)

  test('a full sakila layout has no short stubs and no foreign edge in a stub zone', async () => {
    const schema = await loadFixture('sakila')
    const { positions, edges, metrics } = await layoutSchema(
      await loadTestDeps(),
      { schema, seed: 1 },
    )

    expect(metrics.hard).toEqual({
      tableOverlaps: 0,
      edgesThroughTables: 0,
      sharedSegments: 0,
      endpointsOffRow: 0,
    })
    expect(getStubFaults({ schema, positions, edges })).toEqual([])
  }, 60_000)

  test('the cheap Manhattan routes keep the same stub length', async () => {
    const schema = await loadFixture('sakila')
    const edges = routeManhattan({ schema, positions: sakilaLayout })

    expect(
      getStubFaults({ schema, positions: sakilaLayout, edges }).filter(
        (fault) => !fault.includes('stub zone'),
      ),
    ).toEqual([])
  })
})
