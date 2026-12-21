import type { RefEnd, Table } from './model'

export function getRefEndKey({ tableId, fieldIndexes }: RefEnd) {
  return `${tableId}#${fieldIndexes.join(',')}`
}

export function isCompositeEnd({ fieldIndexes }: RefEnd) {
  return fieldIndexes.length > 1
}

interface GetEndFieldNamesInput {
  table: Table | undefined
  end: RefEnd
}

export function getEndFieldNames({ table, end }: GetEndFieldNamesInput) {
  return end.fieldIndexes.map(
    (fieldIndex) => table?.fields[fieldIndex]?.name ?? '',
  )
}
