export enum ReviewEvent {
  Changed = 'changed',
  Updated = 'updated',
}

export const routeSegments = {
  schemaPage: 's',
  events: 'events',
  api: 'api',
  health: 'health',
  schemas: 'schemas',
  update: 'update',
  shutdown: 'shutdown',
  assets: 'assets',
} as const

export const reviewAssets = {
  schemaPageScript: 'schema-page.js',
  stylesheet: 'review.css',
} as const

export const homePath = '/'
export const healthPath = toPath([routeSegments.api, routeSegments.health])
export const schemasPath = toPath([routeSegments.api, routeSegments.schemas])
export const shutdownPath = toPath([routeSegments.api, routeSegments.shutdown])

export function getSchemaPagePath(id: string) {
  return toPath([routeSegments.schemaPage, id])
}

export function getSchemaEventsPath(id: string) {
  return toPath([routeSegments.events, id])
}

export function getSchemaUpdatePath(id: string) {
  return toPath([
    routeSegments.api,
    routeSegments.schemas,
    id,
    routeSegments.update,
  ])
}

export function getAssetPath(name: string) {
  return toPath([routeSegments.assets, name])
}

function toPath(segments: string[]) {
  return `/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`
}
