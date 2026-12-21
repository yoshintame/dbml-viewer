import { describe, expect, test } from 'bun:test'

import {
  computeMetrics,
  type EvaluatePositionsJob,
  getLayoutSteps,
  getPatchBase,
  getSchemaFingerprint,
  getTableHeight,
  getTableWidth,
  isNoopPlan,
  layoutDbmlFile,
  type LayoutFileDeps,
  type LayoutStep,
  parseSavedLayout,
  planLayoutUpdate,
  type Positions,
  resolveSchemaPath,
  type SavedLayout,
  serializeSavedLayout,
  toSavedLayout,
} from '#src/features/layout/index'
import { parseDbml, type Schema } from '#src/features/schema/index'
import type { DiagramStore, EvaluationPool } from '#src/ports'

import { positionsOf } from './support'

const baseTables = {
  a: ['id int [pk]', 'fk int'],
  b: ['id int [pk]', 'a_id int'],
  c: ['id int [pk]', 'b_id int'],
  d: ['id int [pk]', 'c_id int'],
  e: ['id int [pk]', 'd_id int'],
  f: ['id int [pk]', 'e_id int'],
}
const baseRefs = ['b.a_id > a.id', 'c.b_id > b.id', 'f.e_id > e.id']
const baseGroups = { left: ['a', 'b', 'c'] }

interface DbmlInput {
  tables?: Record<string, string[]>
  refs?: string[]
  groups?: Record<string, string[]>
  extra?: string
}

function toDbml({
  tables = baseTables,
  refs = baseRefs,
  groups = baseGroups,
  extra = '',
}: DbmlInput = {}) {
  return [
    ...Object.entries(tables).map(
      ([name, fields]) => `Table ${name} {\n  ${fields.join('\n  ')}\n}`,
    ),
    ...refs.map((ref) => `Ref: ${ref}`),
    ...Object.entries(groups).map(
      ([name, members]) => `TableGroup ${name} {\n  ${members.join('\n  ')}\n}`,
    ),
    extra,
  ].join('\n\n')
}

function schemaOf(input: DbmlInput = {}): Schema {
  return parseDbml({ name: 'test', source: toDbml(input) })
}

const basePositions = positionsOf({
  a: { x: 0, y: 0 },
  b: { x: 0, y: 136 },
  c: { x: 0, y: 272 },
  d: { x: 700, y: 0 },
  e: { x: 700, y: 400 },
  f: { x: 700, y: 600 },
})

function savedOf(schema = schemaOf(), positions = basePositions) {
  return toSavedLayout({ schema, positions, seed: 1 })
}

function kindsOf(steps: LayoutStep[]) {
  return steps.map((step) => step.kind)
}

interface ExpectPinnedInput {
  positions: Positions
  except?: string[]
}

function expectPinned({ positions, except = [] }: ExpectPinnedInput) {
  for (const [tableId, point] of basePositions)
    if (!except.includes(tableId) && positions.has(tableId))
      expect(positions.get(tableId)).toStrictEqual(point)
}

describe('layout fingerprint', () => {
  const fingerprint = getSchemaFingerprint(schemaOf())

  test('ignores notes, comments, colors, indexes, settings and table order', () => {
    const decorated = schemaOf({
      tables: {
        f: baseTables.f,
        e: baseTables.e,
        d: baseTables.d,
        c: baseTables.c,
        b: ['id int [pk, note: "row id"]', 'a_id int [not null]'],
        a: [
          ...baseTables.a,
          'indexes {\n    (id, fk) [unique]\n  }',
          "Note: 'why a exists'",
        ],
      },
      groups: { left: ['c', 'b', 'a'] },
      extra: [
        '// a comment',
        "Project test {\n  database_type: 'PostgreSQL'\n}",
      ].join('\n'),
    })
    const colored = parseDbml({
      name: 'test',
      source: toDbml().replace(
        'Table a {',
        'Table a [headercolor: #3498DB, note: "a"] {',
      ),
    })

    expect(getSchemaFingerprint(decorated)).toBe(fingerprint)
    expect(getSchemaFingerprint(colored)).toBe(fingerprint)
  })

  test('ignores field notes, flags, defaults and group notes: same sizes, saved layout and plan', () => {
    const annotated = schemaOf({
      tables: {
        ...baseTables,
        a: [
          "id int [pk, increment, note: '''\n    Multi-line\n    rationale <b>\"x\"</b>\n  ''']",
          "fk int [not null, unique, default: 42, note: 'why fk']",
          "Note: '''\n  What a is for.\n  '''",
        ],
        b: ['id int [pk]', 'a_id int [default: `now()`, not null]'],
      },
      extra: "TableGroup other [note: 'Rest of the schema'] {\n  d\n}",
    })
    const plain = schemaOf({
      tables: baseTables,
      extra: 'TableGroup other {\n  d\n}',
    })
    const tableA = annotated.tables.find((table) => table.id === 'a')

    expect(tableA?.note).toBe('What a is for.')
    expect(tableA?.fields[1]?.defaultValue).toBe('42')
    expect(annotated.groups.at(-1)?.note).toBe('Rest of the schema')
    expect(getSchemaFingerprint(annotated)).toBe(getSchemaFingerprint(plain))
    expect(annotated.tables.map(getTableWidth)).toStrictEqual(
      plain.tables.map(getTableWidth),
    )
    expect(annotated.tables.map(getTableHeight)).toStrictEqual(
      plain.tables.map(getTableHeight),
    )
    expect(savedOf(annotated)).toStrictEqual(savedOf(plain))
    expect(
      planLayoutUpdate({ schema: annotated, saved: savedOf(plain) }),
    ).toStrictEqual({ kind: 'unchanged' })
  })

  test('changes with a field type, a field, a group, a ref or a table', () => {
    const changed = [
      schemaOf({ tables: { ...baseTables, a: ['id bigint [pk]', 'fk int'] } }),
      schemaOf({ tables: { ...baseTables, a: [...baseTables.a, 'x int'] } }),
      schemaOf({ groups: { left: ['a', 'b'] } }),
      schemaOf({ refs: [...baseRefs, 'e.d_id > d.id'] }),
      schemaOf({ tables: { ...baseTables, g: ['id int [pk]'] } }),
    ]

    for (const schema of changed)
      expect(getSchemaFingerprint(schema)).not.toBe(fingerprint)
  })
})

describe('saved layout file', () => {
  test('round-trips through its JSON and rejects other versions', () => {
    const saved = savedOf()
    const read = parseSavedLayout(serializeSavedLayout(saved))

    expect(read).toStrictEqual({ kind: 'found', layout: saved })
    expect(
      parseSavedLayout(JSON.stringify({ ...saved, version: 2 })).kind,
    ).toBe('invalid')
    expect(parseSavedLayout('{').kind).toBe('invalid')
  })

  test('keeps tables named like object prototype keys', () => {
    const schema = schemaOf({
      tables: {
        ...baseTables,
        constructor: ['id int [pk]'],
        '"__proto__"': ['id int [pk]'],
      },
      groups: { left: ['a', 'b', 'c'], toString: ['constructor'] },
    })
    const positions = new Map(basePositions)
      .set('constructor', { x: 1400, y: 0 })
      .set('__proto__', { x: 1400, y: 400 })
    const saved = savedOf(schema, positions)
    const read = parseSavedLayout(serializeSavedLayout(saved))

    expect(read).toStrictEqual({ kind: 'found', layout: saved })
    expect(serializeSavedLayout(saved)).toContain('"__proto__": {')
    expect([...saved.tables.keys()]).toContain('__proto__')
    expect([...saved.groups.keys()]).toStrictEqual(['left', 'toString'])
  })

  test('stores positions, sizes and groups by table name and no routes', () => {
    const schema = schemaOf()
    const saved = savedOf(schema)
    const a = schema.tables.find((table) => table.id === 'a')
    if (a === undefined) throw new Error('No table a')

    expect(saved.tables.get('a')).toMatchObject({
      x: 0,
      y: 0,
      width: getTableWidth(a),
      height: getTableHeight(a),
      group: 'left',
    })
    expect(saved.tables.get('d')?.group).toBeUndefined()
    expect([...saved.groups.keys()]).toStrictEqual(['left'])
    expect(Object.keys(saved)).not.toContain('edges')
  })
})

describe('layout plan', () => {
  test('an unchanged schema needs nothing', () => {
    expect(planLayoutUpdate({ schema: schemaOf(), saved: savedOf() })).toEqual({
      kind: 'unchanged',
    })
  })

  test('a new table is inserted and nothing else moves', () => {
    const schema = schemaOf({
      tables: { ...baseTables, g: ['id int [pk]', 'a_id int'] },
      refs: [...baseRefs, 'g.a_id > a.id'],
    })
    const update = planLayoutUpdate({ schema, saved: savedOf() })
    if (update.kind !== 'patch') throw new Error(`Got ${update.kind}`)

    expect(kindsOf(update.steps).toSorted()).toStrictEqual([
      'insert',
      'keep',
      'keep',
      'keep',
      'keep',
      'keep',
      'keep',
      'reroute',
    ])
    const base = getPatchBase({ schema, saved: savedOf(), steps: update.steps })
    expect(base.insertIds).toStrictEqual(['g'])
    expect(base.positions).toStrictEqual(basePositions)
  })

  test('a deleted table is removed and leaves its hole', () => {
    const { f: _f, ...tables } = baseTables
    const schema = schemaOf({ tables, refs: baseRefs.slice(0, 2) })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps).toContainEqual({ kind: 'remove', tableId: 'f' })
    const base = getPatchBase({ schema, saved: savedOf(), steps })
    expect(base.insertIds).toStrictEqual([])
    expect([...base.positions.keys()]).toStrictEqual(['a', 'b', 'c', 'd', 'e'])
    expectPinned({ positions: base.positions })
  })

  test('a table that grows into the one below shifts only the tail of its column', () => {
    const schema = schemaOf({
      tables: { ...baseTables, b: [...baseTables.b, 'x int', 'y int'] },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })
    const resize = steps.find((step) => step.kind === 'resize')

    expect(resize).toStrictEqual({
      kind: 'resize',
      tableId: 'b',
      from: { width: 200, height: 96 },
      to: { width: 200, height: 160 },
      move: { kind: 'shift-tail', dy: 64, tableIds: ['c'] },
    })
    const base = getPatchBase({ schema, saved: savedOf(), steps })
    expect(base.insertIds).toStrictEqual([])
    expect(base.positions.get('c')).toStrictEqual({ x: 0, y: 336 })
    expectPinned({ positions: base.positions, except: ['c'] })
  })

  test('a table that grows with room to spare stays in place', () => {
    const schema = schemaOf({
      tables: { ...baseTables, f: [...baseTables.f, 'x int'] },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps.find((step) => step.kind === 'resize')).toMatchObject({
      tableId: 'f',
      move: { kind: 'in-place' },
    })
    expectPinned({
      positions: getPatchBase({ schema, saved: savedOf(), steps }).positions,
    })
  })

  test('a table that grows sideways into a neighbour is re-placed alone', () => {
    const positions = new Map(basePositions).set('d', { x: 230, y: 0 })
    const schema = schemaOf({
      tables: {
        ...baseTables,
        a: [...baseTables.a, 'a_rather_long_field_name varchar(255)'],
      },
    })
    const saved = savedOf(schemaOf(), positions)
    const steps = getLayoutSteps({ schema, saved })

    expect(steps.find((step) => step.kind === 'resize')).toMatchObject({
      tableId: 'a',
      move: { kind: 'replace' },
    })
    const base = getPatchBase({ schema, saved, steps })
    expect(base.insertIds).toStrictEqual(['a'])
    expect(base.positions.has('a')).toBe(false)
  })

  test('a table that changes group is re-inserted into the new group', () => {
    const schema = schemaOf({ groups: { left: ['a', 'b'], right: ['c'] } })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps).toContainEqual({
      kind: 'regroup',
      tableId: 'c',
      from: 'left',
      to: 'right',
    })
    const base = getPatchBase({ schema, saved: savedOf(), steps })
    expect(base.insertIds).toStrictEqual(['c'])
    expectPinned({ positions: base.positions })
  })

  test('changed refs only re-route', () => {
    const schema = schemaOf({ refs: [...baseRefs, 'e.d_id > d.id'] })
    const update = planLayoutUpdate({ schema, saved: savedOf() })
    if (update.kind !== 'patch') throw new Error(`Got ${update.kind}`)

    expect(
      kindsOf(update.steps).filter((kind) => kind !== 'keep'),
    ).toStrictEqual(['reroute'])
    expect(
      getPatchBase({ schema, saved: savedOf(), steps: update.steps }).positions,
    ).toStrictEqual(basePositions)
  })

  test('a deleted and a new table with the same fields and refs are a rename', () => {
    const { b, ...rest } = baseTables
    const schema = schemaOf({
      tables: { ...rest, b2: b },
      refs: ['b2.a_id > a.id', 'c.b_id > b2.id', 'f.e_id > e.id'],
      groups: { left: ['a', 'b2', 'c'] },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps).toContainEqual({ kind: 'rename', from: 'b', to: 'b2' })
    expect(kindsOf(steps)).not.toContain('insert')
    expect(kindsOf(steps)).not.toContain('remove')
    expect(kindsOf(steps)).not.toContain('reroute')
    const base = getPatchBase({ schema, saved: savedOf(), steps })
    expect(base.positions.get('b2')).toStrictEqual(basePositions.get('b'))
    expect(base.insertIds).toStrictEqual([])
  })

  test('a deleted and a new table with other refs are not a rename', () => {
    const { b, ...rest } = baseTables
    const schema = schemaOf({
      tables: { ...rest, b2: b },
      refs: ['b2.a_id > a.id', 'f.e_id > e.id'],
      groups: { left: ['a', 'b2', 'c'] },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps).toContainEqual({ kind: 'insert', tableId: 'b2' })
    expect(steps).toContainEqual({ kind: 'remove', tableId: 'b' })
  })

  test('related tables renamed together keep their positions', () => {
    const { a, b, ...rest } = baseTables
    const schema = schemaOf({
      tables: { ...rest, 'sales.a': a, 'sales.b': b },
      refs: [
        'sales.b.a_id > sales.a.id',
        'c.b_id > sales.b.id',
        'f.e_id > e.id',
      ],
      groups: { left: ['sales.a', 'sales.b', 'c'] },
    })
    const update = planLayoutUpdate({ schema, saved: savedOf() })
    if (update.kind !== 'patch') throw new Error(`Got ${update.kind}`)

    expect(update.steps).toContainEqual({
      kind: 'rename',
      from: 'a',
      to: 'sales.a',
    })
    expect(update.steps).toContainEqual({
      kind: 'rename',
      from: 'b',
      to: 'sales.b',
    })
    expect(
      kindsOf(update.steps).filter(
        (kind) => !['keep', 'rename'].includes(kind),
      ),
    ).toStrictEqual([])
    const base = getPatchBase({ schema, saved: savedOf(), steps: update.steps })
    expect(base.insertIds).toStrictEqual([])
    expect(base.positions.get('sales.a')).toStrictEqual(basePositions.get('a'))
    expect(base.positions.get('sales.b')).toStrictEqual(basePositions.get('b'))
  })

  test('a rename whose renamed neighbour has no match is dropped', () => {
    const { b, c: _c, ...rest } = baseTables
    const schema = schemaOf({
      tables: { ...rest, b2: b, x: ['id int [pk]', 'b_id int', 'extra int'] },
      refs: ['b2.a_id > a.id', 'x.b_id > b2.id', 'f.e_id > e.id'],
      groups: { left: ['a', 'b2', 'x'] },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(kindsOf(steps)).not.toContain('rename')
    expect(steps).toContainEqual({ kind: 'insert', tableId: 'b2' })
    expect(steps).toContainEqual({ kind: 'remove', tableId: 'b' })
  })

  test('refs are stored by table and field, so a dotted field name survives a rename', () => {
    const dotted = {
      ...baseTables,
      a: ['id int [pk]', '"meta.key" int'],
      b: ['id int [pk]', '"a.meta" int'],
    }
    const dottedRefs = ['b."a.meta" > a."meta.key"', ...baseRefs.slice(1)]
    const saved = savedOf(schemaOf({ tables: dotted, refs: dottedRefs }))
    const { b, ...rest } = dotted
    const schema = schemaOf({
      tables: { ...rest, b2: b },
      refs: ['b2."a.meta" > a."meta.key"', 'c.b_id > b2.id', 'f.e_id > e.id'],
      groups: { left: ['a', 'b2', 'c'] },
    })

    expect(saved.refs).toContainEqual({
      source: { table: 'b', fields: ['a.meta'] },
      target: { table: 'a', fields: ['meta.key'] },
    })
    const steps = getLayoutSteps({ schema, saved })
    expect(steps).toContainEqual({ kind: 'rename', from: 'b', to: 'b2' })
    expect(kindsOf(steps)).not.toContain('reroute')
  })

  test('new tables named like object prototype keys are inserted', () => {
    const schema = schemaOf({
      tables: {
        ...baseTables,
        constructor: ['id int [pk]', 'a_id int'],
        '"__proto__"': ['id int [pk]'],
      },
    })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(steps).toContainEqual({ kind: 'insert', tableId: 'constructor' })
    expect(steps).toContainEqual({ kind: 'insert', tableId: '__proto__' })
    expect(kindsOf(steps)).not.toContain('resize')
    expect(
      getPatchBase({ schema, saved: savedOf(), steps }).insertIds,
    ).toStrictEqual(['constructor', '__proto__'])
  })

  test('more than a third of the tables changed asks for a full re-layout', () => {
    const schema = schemaOf({
      tables: {
        ...baseTables,
        g: ['id int [pk]'],
        h: ['id int [pk]'],
        i: ['id int [pk]'],
        j: ['id int [pk]'],
      },
    })
    const update = planLayoutUpdate({ schema, saved: savedOf() })

    expect(update).toMatchObject({
      kind: 'relayout',
      changedTables: 4,
      tables: 10,
    })
    const twoNew = schemaOf({
      tables: { ...baseTables, g: ['id int [pk]'], h: ['id int [pk]'] },
    })
    expect(planLayoutUpdate({ schema: twoNew, saved: savedOf() }).kind).toBe(
      'patch',
    )
  })

  test('planning again after applying a plan yields only no-op steps', () => {
    const { f: _f, ...tables } = baseTables
    const schema = schemaOf({
      tables: { ...tables, b: [...baseTables.b, 'x int', 'y int'] },
      refs: [...baseRefs.slice(0, 2), 'e.d_id > d.id'],
    })
    const saved = savedOf()
    const steps = getLayoutSteps({ schema, saved })
    expect(isNoopPlan(steps)).toBe(false)
    const base = getPatchBase({ schema, saved, steps })
    expect(
      getPatchBase({ schema, saved, steps: steps.toReversed() }),
    ).toStrictEqual(base)
    const applied = toSavedLayout({
      schema: { ...schema, clusters: base.clusters },
      positions: base.positions,
      seed: saved.seed,
    })

    expect(isNoopPlan(getLayoutSteps({ schema, saved: applied }))).toBe(true)
    expect(planLayoutUpdate({ schema, saved: applied })).toEqual({
      kind: 'unchanged',
    })
  })

  test('a renamed TableGroup keeps every position and its pinned clusters', () => {
    const clustered = {
      ...schemaOf(),
      clusters: [
        {
          id: 'auto-left',
          name: 'a',
          groupId: 'left',
          tableIds: ['a', 'b'],
        },
      ],
    }
    const saved = toSavedLayout({
      schema: clustered,
      positions: basePositions,
      seed: 1,
    })
    const { b, ...rest } = baseTables
    const schema = schemaOf({
      tables: { ...rest, b2: b },
      refs: ['b2.a_id > a.id', 'c.b_id > b2.id', 'f.e_id > e.id'],
      groups: { west: ['a', 'b2', 'c'] },
    })
    const update = planLayoutUpdate({ schema, saved })
    if (update.kind !== 'patch') throw new Error(`Got ${update.kind}`)

    expect(update.steps).toContainEqual({
      kind: 'rename-group',
      from: 'left',
      to: 'west',
    })
    expect(kindsOf(update.steps)).not.toContain('regroup')
    expect(kindsOf(update.steps)).not.toContain('insert')
    const base = getPatchBase({ schema, saved, steps: update.steps })
    expect(base.insertIds).toStrictEqual([])
    expect(base.positions).toStrictEqual(
      new Map(
        [...basePositions].map(([id, point]) => [
          id === 'b' ? 'b2' : id,
          point,
        ]),
      ),
    )
    expect(base.clusters).toStrictEqual([
      { id: 'auto-left', name: 'a', groupId: 'west', tableIds: ['a', 'b2'] },
    ])
    const applied = toSavedLayout({
      schema: { ...schema, clusters: base.clusters },
      positions: base.positions,
      seed: saved.seed,
    })
    expect(planLayoutUpdate({ schema, saved: applied })).toEqual({
      kind: 'unchanged',
    })
  })

  test('a TableGroup that also gains or loses a table is no group rename', () => {
    const schema = schemaOf({ groups: { west: ['a', 'b'] } })
    const steps = getLayoutSteps({ schema, saved: savedOf() })

    expect(kindsOf(steps)).not.toContain('rename-group')
    expect(kindsOf(steps).filter((kind) => kind === 'regroup')).toHaveLength(3)
  })

  test('pinned auto-clusters follow renames and drop removed members', () => {
    const schema = schemaOf()
    const clustered = {
      ...schema,
      clusters: [
        {
          id: 'auto-x',
          name: 'x',
          groupId: undefined,
          tableIds: ['d', 'e', 'f'],
        },
      ],
    }
    const saved: SavedLayout = toSavedLayout({
      schema: clustered,
      positions: basePositions,
      seed: 1,
    })
    const { d, f: _f, ...rest } = baseTables
    const edited = schemaOf({
      tables: { ...rest, d2: d },
      refs: baseRefs.slice(0, 2),
    })
    const steps = getLayoutSteps({ schema: edited, saved })
    expect(steps).toContainEqual({ kind: 'rename', from: 'd', to: 'd2' })

    expect(getPatchBase({ schema: edited, saved, steps }).clusters).toEqual([
      { id: 'auto-x', name: 'x', groupId: undefined, tableIds: ['d2', 'e'] },
    ])
  })
})

function unused(): never {
  throw new Error('Not used by the layout file update')
}

interface FakeDepsInput {
  source: string
  layout: string | undefined
}

function createFakeDeps({ source, layout }: FakeDepsInput) {
  const writes: string[] = []
  const routed: EvaluatePositionsJob[] = []
  const store = {
    readSchemaSource: () => Promise.resolve(source),
    readDiagram: unused,
    writeDiagram: unused,
    readSavedLayout: () =>
      Promise.resolve(
        layout === undefined
          ? { kind: 'missing' as const }
          : parseSavedLayout(layout),
      ),
    writeSavedLayout: ({ layout: written }) => {
      writes.push(serializeSavedLayout(written))
      return Promise.resolve({ kind: 'written' as const })
    },
    writeSvg: unused,
    writePage: unused,
  } satisfies DiagramStore
  const pool = {
    runSeedJobs: unused,
    evaluateStates: unused,
    evaluatePositions: (job) => {
      routed.push(job)
      return Promise.resolve(
        job.layouts.map((positions) => ({
          total: [...positions.values()].reduce(
            (sum, { x, y }) => sum + Math.abs(x) + Math.abs(y),
            0,
          ),
          metrics: computeMetrics({ schema: job.schema, positions, edges: [] }),
          edges: [],
        })),
      )
    },
  } satisfies EvaluationPool
  const deps: LayoutFileDeps = {
    store,
    pool,
    router: { routeEdges: unused },
    startLayouts: { layered: unused, stress: unused },
  }
  return { deps, writes, routed }
}

const run = async (deps: LayoutFileDeps) =>
  (
    await layoutDbmlFile(deps, {
      schemaPath: resolveSchemaPath({ cwd: '/schemas', path: 'test.dbml' }),
      cacheDir: undefined,
      seed: 1,
      relayout: false,
    })
  ).outcome

describe('layout file operation', () => {
  const savedSource = serializeSavedLayout(savedOf())

  test('an unchanged schema is only routed, the layout file is not written', async () => {
    const { deps, writes, routed } = createFakeDeps({
      source: toDbml({ extra: "Note intro {\n  'a new note'\n}" }),
      layout: savedSource,
    })
    const outcome = await run(deps)

    expect(outcome.kind).toBe('unchanged')
    expect(writes).toStrictEqual([])
    expect(routed).toHaveLength(1)
    expect(routed[0]?.layouts).toStrictEqual([basePositions])
  })

  test('a patch keeps every existing table at its exact position except the shifted tail and is idempotent', async () => {
    const source = toDbml({
      tables: {
        ...baseTables,
        b: [...baseTables.b, 'x int', 'y int'],
        g: ['id int [pk]', 'a_id int'],
      },
      refs: [...baseRefs.slice(0, 2), 'g.a_id > a.id'],
      groups: { left: ['a', 'b', 'c', 'g'] },
    })
    const { deps, writes } = createFakeDeps({ source, layout: savedSource })
    const outcome = await run(deps)
    if (outcome.kind !== 'patched') throw new Error(`Got ${outcome.kind}`)

    expect(kindsOf(outcome.steps).toSorted()).toStrictEqual([
      'insert',
      'keep',
      'keep',
      'keep',
      'keep',
      'keep',
      'reroute',
      'resize',
    ])
    const { positions } = outcome.diagram
    expectPinned({ positions, except: ['c'] })
    expect(positions.get('c')).toStrictEqual({ x: 0, y: 336 })
    expect(positions.has('g')).toBe(true)
    expect(writes).toHaveLength(1)
    const written = parseSavedLayout(writes[0] ?? '')
    if (written.kind !== 'found') throw new Error('Invalid written layout')
    expect(written.layout.tables.get('g')?.group).toBe('left')

    const again = createFakeDeps({ source, layout: writes[0] })
    expect((await run(again.deps)).kind).toBe('unchanged')
    expect(again.writes).toStrictEqual([])
  })

  test('a new table named constructor is inserted, not taken as saved', async () => {
    const source = toDbml({
      tables: { ...baseTables, constructor: ['id int [pk]', 'a_id int'] },
      refs: [...baseRefs, 'constructor.a_id > a.id'],
    })
    const { deps, writes } = createFakeDeps({ source, layout: savedSource })
    const outcome = await run(deps)
    if (outcome.kind !== 'patched') throw new Error(`Got ${outcome.kind}`)

    expect(outcome.steps).toContainEqual({
      kind: 'insert',
      tableId: 'constructor',
    })
    expectPinned({ positions: outcome.diagram.positions })
    expect(outcome.diagram.positions.has('constructor')).toBe(true)
    expect(writes).toHaveLength(1)
  })

  test('too many changes and an unreadable layout file are reported, not patched', async () => {
    const tooMany = createFakeDeps({
      source: toDbml({
        tables: Object.fromEntries(
          ['g', 'h', 'i', 'j'].map((name) => [name, ['id int [pk]']]),
        ),
        refs: [],
        groups: {},
      }),
      layout: savedSource,
    })
    const invalid = createFakeDeps({
      source: toDbml(),
      layout: '{"version":9}',
    })

    expect(await run(tooMany.deps)).toMatchObject({
      kind: 'too-many-changes',
      changedTables: 10,
      tables: 6,
    })
    expect((await run(invalid.deps)).kind).toBe('invalid-layout-file')
    expect([...tooMany.writes, ...invalid.writes]).toStrictEqual([])
  })
})
