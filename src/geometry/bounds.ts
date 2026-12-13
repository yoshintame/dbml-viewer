import type { GroupBox } from './groups'
import type { Point, Rect } from './model'

export function getBounds(rects: Rect[]): Rect {
  const minX = Math.min(...rects.map((rect) => rect.x))
  const minY = Math.min(...rects.map((rect) => rect.y))
  const maxX = Math.max(...rects.map((rect) => rect.x + rect.width))
  const maxY = Math.max(...rects.map((rect) => rect.y + rect.height))
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function getRectIntersectionArea(a: Rect, b: Rect) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.max(0, width) * Math.max(0, height)
}

interface GetDiagramBoundsInput {
  rects: Rect[]
  groupBoxes: GroupBox[]
  edges: { points: Point[] }[]
}

export function getDiagramBounds({
  rects,
  groupBoxes,
  edges,
}: GetDiagramBoundsInput): Rect {
  return getBounds([
    ...rects,
    ...groupBoxes.map(({ box }) => box),
    ...edges.flatMap((edge) =>
      edge.points.map((point) => ({ ...point, width: 0, height: 0 })),
    ),
  ])
}
