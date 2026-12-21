import type { Point } from '#src/features/layout/model/geometry/index'
import {
  Cardinality,
  type Group,
  type Ref,
  type Schema,
  type Table,
} from '#src/features/schema/index'

export function makeTable(id: string, groupId?: string): Table {
  return {
    id,
    name: id,
    fields: [
      { name: 'id', type: 'int', isPrimaryKey: true },
      { name: 'fk', type: 'int', isPrimaryKey: false },
    ],
    groupId,
    headerColor: undefined,
  }
}

interface MakeRefInput {
  id: string
  from: string
  to: string
}

export function makeRef({ id, from, to }: MakeRefInput): Ref {
  return {
    id,
    source: { tableId: from, fieldIndex: 1, cardinality: Cardinality.Many },
    target: { tableId: to, fieldIndex: 0, cardinality: Cardinality.One },
  }
}

interface MakeSchemaInput {
  tables: Table[]
  refs?: Ref[]
  groups?: Group[]
}

export function makeSchema({
  tables,
  refs = [],
  groups = [],
}: MakeSchemaInput): Schema {
  return { name: 'test', tables, refs, groups, clusters: [] }
}

export function positionsOf(entries: Record<string, Point>) {
  return new Map(Object.entries(entries))
}
