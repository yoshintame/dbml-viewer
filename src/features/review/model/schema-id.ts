import { basename } from 'node:path'

import { hashText } from '#src/shared/random/index'

const idHashLength = 8
const maxSlugLength = 40

export function getSchemaName(path: string) {
  return basename(path).replace(/\.dbml$/, '')
}

export function getSchemaId(path: string) {
  const slug = getSchemaName(path)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, maxSlugLength)
    .replace(/-+$/, '')
  return `${slug.length === 0 ? 'schema' : slug}-${hashText(path).slice(0, idHashLength)}`
}

export function getSourceHash(source: string) {
  return hashText(source)
}
