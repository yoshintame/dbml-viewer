import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ClientAsset {
  body: string
  contentType: string
}

export async function buildClientAssets(entries: URL[]) {
  const build = await Bun.build({
    entrypoints: entries.map((entry) => fileURLToPath(entry)),
    target: 'browser',
    minify: true,
    naming: '[name].[ext]',
  })
  if (!build.success)
    throw new AggregateError(build.logs, 'The client assets did not build')

  return new Map<string, ClientAsset>(
    await Promise.all(
      build.outputs.map(
        async (output) =>
          [
            basename(output.path),
            { body: await output.text(), contentType: output.type },
          ] as const,
      ),
    ),
  )
}
