import { expect, test } from 'bun:test'

import { Cardinality, parseDbml } from '#src/features/schema/index'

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

test('parsing qualifies non-public table ids, maps cardinalities, uses the first field of composite refs and keeps groups', () => {
  const schema = parseDbml({ name: 'sample', source })

  expect(schema).toEqual({
    name: 'sample',
    tables: [
      {
        id: 'core.account',
        name: 'core.account',
        fields: [
          { name: 'id', type: 'bigint', isPrimaryKey: true },
          { name: 'owner_id', type: 'bigint', isPrimaryKey: false },
        ],
        groupId: 'core_group',
        headerColor: undefined,
      },
      {
        id: 'core.audit',
        name: 'core.audit',
        fields: [
          { name: 'id', type: 'bigint', isPrimaryKey: true },
          { name: 'account_id', type: 'bigint', isPrimaryKey: false },
          { name: 'region', type: 'varchar(8)', isPrimaryKey: false },
        ],
        groupId: 'core_group',
        headerColor: undefined,
      },
      {
        id: 'users',
        name: 'users',
        fields: [
          { name: 'id', type: 'bigint', isPrimaryKey: true },
          { name: 'account_id', type: 'bigint', isPrimaryKey: false },
          { name: 'region', type: 'varchar(8)', isPrimaryKey: false },
        ],
        groupId: undefined,
        headerColor: undefined,
      },
    ],
    refs: [
      {
        id: 'ref-0',
        source: {
          tableId: 'core.account',
          fieldIndex: 1,
          cardinality: Cardinality.Many,
        },
        target: {
          tableId: 'users',
          fieldIndex: 0,
          cardinality: Cardinality.One,
        },
      },
      {
        id: 'ref-1',
        source: {
          tableId: 'users',
          fieldIndex: 1,
          cardinality: Cardinality.One,
        },
        target: {
          tableId: 'core.audit',
          fieldIndex: 1,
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
      },
    ],
    clusters: [],
  })
})
