import { parseDiagramFile } from '#src/features/layout/index'
import type { DiagramStore } from '#src/ports'

export function createFsDiagramStore() {
  return {
    readSchemaSource: (path) => Bun.file(path).text(),
    readDiagram: async (path) => parseDiagramFile(await Bun.file(path).text()),
    writeDiagram: async ({ path, diagram }) => {
      await Bun.write(path, `${JSON.stringify(diagram, null, 2)}\n`)
    },
    writeSvg: async ({ path, svg }) => {
      await Bun.write(path, svg)
    },
  } satisfies DiagramStore
}
