import type { Point } from '#src/features/layout/model/geometry/index'
import {
  Cardinality,
  type Field,
  type Group,
  type Ref,
  type Schema,
  type Table,
} from '#src/features/schema/index'

interface MakeFieldInput {
  name: string
  type?: string
  isPrimaryKey?: boolean
}

export function makeField({
  name,
  type = 'int',
  isPrimaryKey = false,
}: MakeFieldInput): Field {
  return {
    name,
    type,
    isPrimaryKey,
    isNotNull: false,
    isUnique: false,
    isIncrement: false,
    defaultValue: undefined,
    note: undefined,
  }
}

export function makeTable(id: string, groupId?: string): Table {
  return {
    id,
    name: id,
    fields: [
      makeField({ name: 'id', isPrimaryKey: true }),
      makeField({ name: 'fk' }),
    ],
    groupId,
    headerColor: undefined,
    note: undefined,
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
    source: { tableId: from, fieldIndexes: [1], cardinality: Cardinality.Many },
    target: { tableId: to, fieldIndexes: [0], cardinality: Cardinality.One },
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

export const sakilaLayout = positionsOf({
  actor: { x: 24, y: 60 },
  address: { x: 874, y: 888 },
  category: { x: 416, y: 564 },
  city: { x: 470, y: 888 },
  country: { x: 66, y: 952 },
  customer: { x: 1388, y: 324 },
  film: { x: 820, y: 92 },
  film_actor: { x: 416, y: 60 },
  film_category: { x: 416, y: 396 },
  film_text: { x: 416, y: 228 },
  inventory: { x: 1388, y: 60 },
  language: { x: 820, y: 612 },
  payment: { x: 1812, y: 92 },
  rental: { x: 1812, y: 388 },
  staff: { x: 1830, y: 856 },
  store: { x: 1390, y: 824 },
})
