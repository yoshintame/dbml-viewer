import { isAbsolute, resolve } from 'node:path'

import { hashText } from '#src/shared/random/index'

export type AbsolutePath = string & { readonly brand: 'AbsolutePath' }

interface ResolveSchemaPathInput {
  cwd: string
  path: string
}

export function resolveSchemaPath({
  cwd,
  path,
}: ResolveSchemaPathInput): AbsolutePath {
  if (!isAbsolute(cwd))
    throw new Error(`The working directory ${cwd} is not absolute`)
  return resolve(cwd, path) as AbsolutePath
}

interface GetLayoutFilePathInput {
  schemaPath: AbsolutePath
  cacheDir: string | undefined
}

export function getLayoutFilePath({
  schemaPath,
  cacheDir,
}: GetLayoutFilePathInput) {
  return cacheDir === undefined
    ? `${schemaPath.replace(/\.dbml$/, '')}.layout.json`
    : `${cacheDir.replace(/\/$/, '')}/${hashText(schemaPath)}.layout.json`
}
