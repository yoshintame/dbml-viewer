import { describe, expect, test } from 'bun:test'

import { createElkStartLayouts } from '#src/adapters/elk/index'
import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { applySchemaEdit, SchemaEdit } from '#src/features/bench/index'
import {
  computeMetrics,
  createInlinePool,
  type EvaluatePositionsJob,
  getEndAnchors,
  getEndOffset,
  getLayoutSteps,
  getPortsByEdge,
  getRouteLayout,
  getSchemaFingerprint,
  getTableRects,
  getTableWidth,
  haveCommonPort,
  insertPinned,
  parseSavedLayout,
  planLayoutUpdate,
  type RoutedEdge,
  routeManhattan,
  serializeSavedLayout,
  tableGeometry,
  toSavedLayout,
} from '#src/features/layout/index'
import { renderSvg } from '#src/features/render/index'
import { getJunctions } from '#src/features/render/model/junctions'
import { parseDbml, type Schema } from '#src/features/schema/index'

import { positionsOf } from './support'

const tables = `
Table node {
  id int [pk]
  owner_id int
  kind text
  created_by int
}

Table item {
  id int [pk]
  node_id int
  parent_id int
  label text
  item_key text
}
`
const singleRefs = [
  'Ref: item.node_id > node.id',
  'Ref: node.owner_id > node.id',
  'Ref: item.parent_id > item.id',
]
const compositeRef =
  'Ref: node.(owner_id, created_by) > item.(node_id, item_key)'

function schemaOf(refs: string[]): Schema {
  return parseDbml({ name: 'scene', source: [tables, ...refs].join('\n') })
}

const schema = schemaOf([...singleRefs, compositeRef])
const anchors = getEndAnchors(schema)
const positions = positionsOf({
  node: { x: 0, y: 0 },
  item: { x: 600, y: 40 },
})

function rowCenter(fieldIndex: number) {
  return (
    tableGeometry.headerHeight + tableGeometry.rowHeight * (fieldIndex + 0.5)
  )
}

function getComposite() {
  const ref = schema.refs.at(-1)
  if (ref === undefined) throw new Error('No composite ref')
  return ref
}

async function routeScene() {
  const router = createLibavoidRouter(await loadAvoid())
  return getRouteLayout({ routeEdges: router.routeEdges })({
    schema,
    positions,
  })
}

describe('parsing composite refs', () => {
  test('both ends keep every field in order, also when the members are not adjacent', () => {
    expect(getComposite()).toMatchObject({
      source: { tableId: 'node', fieldIndexes: [1, 3] },
      target: { tableId: 'item', fieldIndexes: [1, 4] },
    })
  })

  test('an unknown member field is an error', () => {
    expect(() =>
      schemaOf(['Ref: node.(owner_id, nope) > item.(node_id, item_key)']),
    ).toThrow()
  })
})

describe('ports of composite ends', () => {
  test('a composite end is its own port, never the port of a single-field ref on its first field', () => {
    const edges = schema.refs.map((ref) => ({ refId: ref.id, points: [] }))
    const ports = getPortsByEdge({ schema, edges })

    expect(ports.at(-1)).toStrictEqual(['node#1,3', 'item#1,4'])
    expect(ports[0]).toStrictEqual(['item#1', 'node#0'])
    expect(haveCommonPort(ports.at(-1), ports[0])).toBe(false)
    expect(haveCommonPort(ports.at(-1), ports[1])).toBe(false)
  })

  test('the pin sits on the row boundary nearest the middle of the members, never on a row centre', () => {
    const { source, target } = getComposite()
    const sourceOffset = getEndOffset({ anchors, end: source })
    const targetOffset = getEndOffset({ anchors, end: target })

    expect(sourceOffset).toBe(tableGeometry.headerHeight + 2 * 32)
    expect(targetOffset).toBe(tableGeometry.headerHeight + 3 * 32)
    for (const offset of [sourceOffset, targetOffset])
      for (const fieldIndex of [0, 1, 2, 3, 4])
        expect(Math.abs(offset - rowCenter(fieldIndex))).toBeGreaterThanOrEqual(
          tableGeometry.rowHeight / 2,
        )
  })

  test('two composite ends over the same rows of a table get different pins when the span allows', () => {
    const twin = schemaOf([
      compositeRef,
      'Ref: node.(owner_id, kind, created_by) > item.(node_id, label, item_key)',
    ])
    const [first, second] = twin.refs
    if (first === undefined || second === undefined) throw new Error('No refs')
    const offsets = [first.source, second.source].map((end) =>
      getEndOffset({ anchors: getEndAnchors(twin), end }),
    )

    expect(new Set(offsets).size).toBe(2)
  })

  test('the Manhattan estimate leaves a composite end at its pin', () => {
    const edge = routeManhattan({ schema, positions }).at(-1)
    const { source, target } = getComposite()

    expect(edge?.points[0]?.y).toBe(getEndOffset({ anchors, end: source }))
    expect(edge?.points.at(-1)?.y).toBe(
      40 + getEndOffset({ anchors, end: target }),
    )
  })
})

describe('routing composite refs', () => {
  test('libavoid attaches the composite edge at its pin, with no junction into the single-field trunks', async () => {
    const edges = await routeScene()
    const composite = edges.at(-1)
    const { source, target } = getComposite()
    const metrics = computeMetrics({ schema, positions, edges })

    expect(composite?.points[0]?.y).toBe(getEndOffset({ anchors, end: source }))
    expect(composite?.points.at(-1)?.y).toBe(
      40 + getEndOffset({ anchors, end: target }),
    )
    expect(metrics.hard).toStrictEqual({
      tableOverlaps: 0,
      edgesThroughTables: 0,
      sharedSegments: 0,
      endpointsOffRow: 0,
    })
    for (const single of edges.slice(0, 2))
      expect(
        getJunctions({
          schema,
          edges: [single, composite ?? missing()],
          cornerRadius: 9,
        }),
      ).toStrictEqual([])
  }, 30_000)
})

describe('pins of composite ends while tables are inserted', () => {
  const overlapping = parseDbml({
    name: 'overlapping',
    source: `
Table hub {
  id int [pk]
  a int
  b int
  c int
}

Table wide {
  id int [pk]
  a int
  b int
  c int
}

Table narrow {
  id int [pk]
  a int
  c int
}

Ref: hub.(a, b, c) > wide.(a, b, c)
Ref: hub.(a, c) > narrow.(a, c)
`,
  })

  test('two overlapping composite ends to two tables inserted one by one keep the pins of a full routing', async () => {
    const router = createLibavoidRouter(await loadAvoid())
    const inline = createInlinePool(router.routeEdges)
    const evaluated: { refCount: number; edges: RoutedEdge[] }[] = []
    const pool = {
      ...inline,
      evaluatePositions: async (job: EvaluatePositionsJob) => {
        const scores = await inline.evaluatePositions(job)
        for (const { edges } of scores)
          evaluated.push({ refCount: job.schema.refs.length, edges })
        return scores
      },
    }
    const { positions: inserted } = await insertPinned(
      { pool },
      {
        schema: overlapping,
        base: positionsOf({ hub: { x: 0, y: 0 } }),
        tableIds: ['narrow', 'wide'],
        shortlistSize: 2,
      },
    )
    const full = getRouteLayout({ routeEdges: router.routeEdges })({
      schema: overlapping,
      positions: inserted,
    })
    const pinByRef = new Map(
      full.map((edge) => [edge.refId, edge.points[0]?.y]),
    )

    expect(new Set(pinByRef.values()).size).toBe(2)
    expect(evaluated.map(({ refCount }) => refCount)).toContain(1)
    for (const { edges } of evaluated)
      for (const edge of edges)
        expect(edge.points[0]?.y).toBe(pinByRef.get(edge.refId))
  }, 30_000)
})

describe('composite ends after a schema edit renumbers their fields', () => {
  const invoice = parseDbml({
    name: 'invoice',
    source: `
Table invoice {
  id int [pk]
  memo text
  kind text
  account_id int
  region text
}

Table account {
  id int [pk]
  region text
}

Ref: invoice.kind > account.id
Ref: invoice.(account_id, region) > account.(id, region)
`,
  })
  const edited = applySchemaEdit({
    schema: invoice,
    edit: SchemaEdit.DeleteField,
  })
  const placed = positionsOf({
    invoice: { x: 0, y: 0 },
    account: { x: 600, y: 40 },
  })
  const sourcePin = tableGeometry.headerHeight + 3 * tableGeometry.rowHeight
  const targetPin = 40 + tableGeometry.headerHeight + tableGeometry.rowHeight

  test('deleting a field before the members shifts the composite end', () => {
    expect(edited.tables[0]?.fields.map(({ name }) => name)).toStrictEqual([
      'id',
      'kind',
      'account_id',
      'region',
    ])
    expect(edited.refs[1]?.source.fieldIndexes).toStrictEqual([2, 3])
  })

  test('the Manhattan estimate pins the composite edge on the shifted member rows', () => {
    const edge = getCompositeEdge(
      routeManhattan({ schema: edited, positions: placed }),
    )

    expect(edge.points[0]?.y).toBe(sourcePin)
    expect(edge.points.at(-1)?.y).toBe(targetPin)
  })

  test('libavoid pins the composite edge on the shifted member rows', async () => {
    const router = createLibavoidRouter(await loadAvoid())
    const edge = getCompositeEdge(
      getRouteLayout({ routeEdges: router.routeEdges })({
        schema: edited,
        positions: placed,
      }),
    )

    expect(edge.points[0]?.y).toBe(sourcePin)
    expect(edge.points.at(-1)?.y).toBe(targetPin)
  }, 30_000)

  test('the ELK start lays the edited schema out', async () => {
    const start = await createElkStartLayouts().layered(edited)

    expect([...start.keys()].toSorted()).toStrictEqual(['account', 'invoice'])
  })
})

function getCompositeEdge(edges: RoutedEdge[]) {
  return edges.find(({ refId }) => refId === 'ref-1') ?? missing()
}

describe('metrics on composite ends', () => {
  test('an end anywhere on the bracket span is on its rows, outside it is not', () => {
    expect(countEndsOffRows(rowCenter(1))).toBe(0)
    expect(countEndsOffRows(rowCenter(2))).toBe(0)
    expect(countEndsOffRows(rowCenter(3))).toBe(0)
    expect(countEndsOffRows(rowCenter(0) - 1)).toBe(1)
  })
})

function countEndsOffRows(sourceY: number) {
  const rects = getTableRects({ schema, positions })
  const node = rects.get('node') ?? missing()
  const item = rects.get('item') ?? missing()
  const targetY = item.y + rowCenter(2)
  const edges: RoutedEdge[] = [
    {
      refId: getComposite().id,
      points: [
        { x: node.x + node.width, y: sourceY },
        { x: 400, y: sourceY },
        { x: 400, y: targetY },
        { x: item.x, y: targetY },
      ],
    },
  ]
  return computeMetrics({
    schema: { ...schema, refs: [getComposite()] },
    positions,
    edges,
  }).hard.endpointsOffRow
}

describe('drawing composite refs', () => {
  const compositeEdges = routeManhattan({ schema, positions })
  const nodeRight = getTableWidth(schema.tables[0] ?? missing())

  test('a bracket inside the table spans the member rows with a tick on each member and a stem at the pin', () => {
    const svg = renderSvg({ schema, positions, edges: compositeEdges })
    const brackets = svg.match(/<path class="composite-bracket" d="[^"]*"/g)

    expect(brackets).toStrictEqual([
      `<path class="composite-bracket" d="M ${nodeRight - 4} 80 V 144 M ${nodeRight - 4} 80 h -3 M ${nodeRight - 4} 144 h -3 M ${nodeRight - 4} 96 H ${nodeRight}"`,
      '<path class="composite-bracket" d="M 604 120 V 216 M 604 120 h 3 M 604 216 h 3 M 604 168 H 600"',
    ])
  })

  test('member fields of a composite foreign key name the target with all its fields', () => {
    const svg = renderSvg({ schema, positions, edges: compositeEdges })

    expect(svg).toContain(
      'data-table="node" data-name="created_by" data-type="int" data-flags="FK → item.(node_id, item_key)"',
    )
    expect(svg).toContain(
      'data-table="node" data-name="owner_id" data-type="int" data-flags="FK → node.id&#10;FK → item.(node_id, item_key)"',
    )
  })
})

describe('composite refs in the layout file', () => {
  const saved = toSavedLayout({ schema, positions, seed: 1 })

  test('refs are stored with the full field tuple of each end and round-trip', () => {
    expect(saved.refs).toContainEqual({
      source: { table: 'node', fields: ['owner_id', 'created_by'] },
      target: { table: 'item', fields: ['node_id', 'item_key'] },
    })
    const read = parseSavedLayout(serializeSavedLayout(saved))

    expect(read).toStrictEqual({ kind: 'found', layout: saved })
  })

  test('a schema without composite refs keeps the fingerprint of layout files written before them', () => {
    expect(getSchemaFingerprint(schemaOf(singleRefs))).toBe('ba5155ad2281ae94')
  })

  test('an older file with one field per end is read and only re-routes the composite ref', () => {
    const legacy = JSON.parse(serializeSavedLayout(saved)) as {
      refs: { source: unknown; target: unknown }[]
    }
    legacy.refs = [
      ...singleRefs.map((line) => {
        const [from, to] = line.replace('Ref: ', '').split(' > ')
        const [fromTable, fromField] = (from ?? '').split('.')
        const [toTable, toField] = (to ?? '').split('.')
        return {
          source: { table: fromTable, field: fromField },
          target: { table: toTable, field: toField },
        }
      }),
      {
        source: { table: 'node', field: 'owner_id' },
        target: { table: 'item', field: 'node_id' },
      },
    ]
    const read = parseSavedLayout(JSON.stringify(legacy))
    if (read.kind !== 'found') throw new Error(`Got ${read.kind}`)

    expect(read.layout.refs).toContainEqual({
      source: { table: 'node', fields: ['owner_id'] },
      target: { table: 'item', fields: ['node_id'] },
    })
    const update = planLayoutUpdate({
      schema,
      saved: { ...read.layout, fingerprint: 'stale' },
    })
    expect(update.kind).toBe('patch')
    expect(
      getLayoutSteps({ schema, saved: read.layout })
        .map((step) => step.kind)
        .filter((kind) => kind !== 'keep'),
    ).toStrictEqual(['reroute'])
  })
})

function missing(): never {
  throw new Error('Missing fixture table')
}
