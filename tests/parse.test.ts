import { describe, expect, test } from 'bun:test'

import {
  Cardinality,
  getFieldKey,
  getForeignKeyDirection,
  getForeignKeyTargetsByField,
  parseDbml,
} from '#src/features/schema/index'

import { makeField } from './support'

const source = `
Table "core"."account" {
  "id" bigint [pk]
  "owner_id" bigint
}

Table "users" {
  "id" bigint [pk]
  "account_id" bigint
  "region" varchar(8)
}

Table "core"."audit" {
  "id" bigint [pk]
  "account_id" bigint
  "region" varchar(8)
}

Ref: "core"."account"."owner_id" > "users"."id"
Ref: "users".("account_id", "region") - "core"."audit".("account_id", "region")

TableGroup core_group {
  "core"."account"
  "core"."audit"
}
`

test('parsing qualifies non-public table ids, maps cardinalities, keeps every field of composite refs and keeps groups', () => {
  const schema = parseDbml({ name: 'sample', source })

  expect(schema).toEqual({
    name: 'sample',
    tables: [
      {
        id: 'core.account',
        name: 'core.account',
        fields: [
          makeField({ name: 'id', type: 'bigint', isPrimaryKey: true }),
          makeField({ name: 'owner_id', type: 'bigint' }),
        ],
        groupId: 'core_group',
        headerColor: undefined,
        note: undefined,
      },
      {
        id: 'core.audit',
        name: 'core.audit',
        fields: [
          makeField({ name: 'id', type: 'bigint', isPrimaryKey: true }),
          makeField({ name: 'account_id', type: 'bigint' }),
          makeField({ name: 'region', type: 'varchar(8)' }),
        ],
        groupId: 'core_group',
        headerColor: undefined,
        note: undefined,
      },
      {
        id: 'users',
        name: 'users',
        fields: [
          makeField({ name: 'id', type: 'bigint', isPrimaryKey: true }),
          makeField({ name: 'account_id', type: 'bigint' }),
          makeField({ name: 'region', type: 'varchar(8)' }),
        ],
        groupId: undefined,
        headerColor: undefined,
        note: undefined,
      },
    ],
    refs: [
      {
        id: 'ref-0',
        source: {
          tableId: 'core.account',
          fieldIndexes: [1],
          cardinality: Cardinality.Many,
        },
        target: {
          tableId: 'users',
          fieldIndexes: [0],
          cardinality: Cardinality.One,
        },
      },
      {
        id: 'ref-1',
        source: {
          tableId: 'users',
          fieldIndexes: [1, 2],
          cardinality: Cardinality.One,
        },
        target: {
          tableId: 'core.audit',
          fieldIndexes: [1, 2],
          cardinality: Cardinality.One,
        },
      },
    ],
    groups: [
      {
        id: 'core_group',
        name: 'core_group',
        tableIds: ['core.account', 'core.audit'],
        color: undefined,
        note: undefined,
      },
    ],
    clusters: [],
  })
})

describe('notes and field flags', () => {
  const noted = `
Table "core"."account" [headercolor: #3498DB] {
  "id" bigint [pk, increment, note: 'Surrogate key']
  "email" varchar(255) [not null, unique, default: 'nobody@example.com', note: '''
    Login of the account.
      Indented line stays indented.

    Compared case-insensitively.
  ''']
  "plan" text [default: \`'free'::text\`, note: 'Says <b>"free"</b> & \\'pro\\'']
  "seats" int [default: 1]
  "active" boolean [null, default: true]
  "deleted_at" timestamptz [default: null]
  Note: '  Accounts of paying customers.  '
}

Table plain {
  id int [pk]
  account_id bigint [ref: > "core"."account"."id"]
}

TableGroup billing [note: 'Money and plans'] {
  "core"."account"
}

TableGroup other {
  plain
  Note: '''
  Everything else.
  Second line.
  '''
}
`

  test('keeps table, field and group notes trimmed but verbatim, and every field flag', () => {
    const schema = parseDbml({ name: 'noted', source: noted })
    const [account, plain] = schema.tables

    expect(account?.note).toBe('Accounts of paying customers.')
    expect(account?.headerColor).toBe('#3498DB')
    expect(account?.fields).toStrictEqual([
      {
        ...makeField({ name: 'id', type: 'bigint', isPrimaryKey: true }),
        isIncrement: true,
        note: 'Surrogate key',
      },
      {
        ...makeField({ name: 'email', type: 'varchar(255)' }),
        isNotNull: true,
        isUnique: true,
        defaultValue: "'nobody@example.com'",
        note: 'Login of the account.\n  Indented line stays indented.\n\nCompared case-insensitively.',
      },
      {
        ...makeField({ name: 'plan', type: 'text' }),
        defaultValue: "`'free'::text`",
        note: `Says <b>"free"</b> & 'pro'`,
      },
      { ...makeField({ name: 'seats', type: 'int' }), defaultValue: '1' },
      {
        ...makeField({ name: 'active', type: 'boolean' }),
        defaultValue: 'true',
      },
      {
        ...makeField({ name: 'deleted_at', type: 'timestamptz' }),
        defaultValue: 'null',
      },
    ])
    expect(plain?.note).toBeUndefined()
    expect(plain?.fields.map((field) => field.note)).toStrictEqual([
      undefined,
      undefined,
    ])
    expect(
      schema.groups.map(({ name, note }) => ({ name, note })),
    ).toStrictEqual([
      { name: 'billing', note: 'Money and plans' },
      { name: 'other', note: 'Everything else.\nSecond line.' },
    ])
  })
})

describe('foreign keys', () => {
  const schema = parseDbml({
    name: 'keys',
    source: `
Table a {
  id int [pk]
}
Table b {
  id int [pk]
  a_id int
  twin_id int
}
Table c {
  id int [pk]
  b_id int
}
Ref: a.id < b.a_id
Ref: b.twin_id - a.id
Ref: c.b_id <> b.id
`,
  })

  test('the many end of a ref is the foreign key, otherwise its first endpoint', () => {
    expect(
      schema.refs.map((ref) => {
        const { from, to } = getForeignKeyDirection(ref)
        return [from.tableId, from.fieldIndexes, to.tableId, to.fieldIndexes]
      }),
    ).toStrictEqual([
      ['b', [1], 'a', [0]],
      ['b', [2], 'a', [0]],
      ['c', [1], 'b', [0]],
    ])
  })

  test('targets are listed per foreign key field by table and field name', () => {
    expect([...getForeignKeyTargetsByField(schema)]).toStrictEqual([
      [
        getFieldKey({ tableId: 'b', fieldIndex: 1 }),
        [{ table: 'a', fields: ['id'] }],
      ],
      [
        getFieldKey({ tableId: 'b', fieldIndex: 2 }),
        [{ table: 'a', fields: ['id'] }],
      ],
      [
        getFieldKey({ tableId: 'c', fieldIndex: 1 }),
        [{ table: 'b', fields: ['id'] }],
      ],
    ])
  })
})
