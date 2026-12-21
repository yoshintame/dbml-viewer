import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

interface WriteFileAtomicallyInput {
  path: string
  content: string
  mode?: number
}

export async function writeFileAtomically({
  path,
  content,
  mode = 0o666,
}: WriteFileAtomicallyInput) {
  const directory = dirname(path)
  const tempPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`)
  await mkdir(directory, { recursive: true })
  const file = await open(tempPath, 'wx', mode)
  try {
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(tempPath, path)
  } catch (error) {
    await rm(tempPath, { force: true })
    throw error
  }
}
