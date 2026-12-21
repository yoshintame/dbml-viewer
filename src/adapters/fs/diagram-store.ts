import { parseLayoutFile } from '#src/features/layout/index'
import type { DiagramStore } from '#src/ports'

export function createFsDiagramStore() {
  return {
    readSchemaSource: (path) => Bun.file(path).text(),
    readLayout: async (path) => parseLayoutFile(await Bun.file(path).text()),
    writeLayout: async ({ path, layout }) => {
      await Bun.write(path, `${JSON.stringify(layout, null, 2)}\n`)
    },
    writeSvg: async ({ path, svg }) => {
      await Bun.write(path, svg)
    },
  } satisfies DiagramStore
}
