import { join } from 'node:path'

interface GetReviewPathsInput {
  env: Record<string, string | undefined>
  home: string
}

export interface ReviewPaths {
  stateDir: string
  layoutCacheDir: string
}

export function getReviewPaths({
  env,
  home,
}: GetReviewPathsInput): ReviewPaths {
  return {
    stateDir: join(
      env['XDG_STATE_HOME'] ?? join(home, '.local', 'state'),
      'dbml-viewer',
    ),
    layoutCacheDir: join(
      env['XDG_CACHE_HOME'] ?? join(home, '.cache'),
      'dbml-viewer',
    ),
  }
}

export function getServerLogPath(stateDir: string) {
  return join(stateDir, 'server.log')
}
