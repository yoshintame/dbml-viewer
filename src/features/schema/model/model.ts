export enum Cardinality {
  One = 'one',
  Many = 'many',
}

export interface Field {
  name: string
  type: string
  isPrimaryKey: boolean
  isNotNull: boolean
  isUnique: boolean
  isIncrement: boolean
  defaultValue: string | undefined
  note: string | undefined
}

export interface Table {
  id: string
  name: string
  fields: Field[]
  groupId: string | undefined
  headerColor: string | undefined
  note: string | undefined
}

export interface RefEnd {
  tableId: string
  fieldIndexes: number[]
  cardinality: Cardinality
}

export interface Ref {
  id: string
  source: RefEnd
  target: RefEnd
}

export interface Group {
  id: string
  name: string
  tableIds: string[]
  color: string | undefined
  note: string | undefined
}

export interface Cluster {
  id: string
  name: string
  groupId: string | undefined
  tableIds: string[]
}

export interface Schema {
  name: string
  tables: Table[]
  refs: Ref[]
  groups: Group[]
  clusters: Cluster[]
}
