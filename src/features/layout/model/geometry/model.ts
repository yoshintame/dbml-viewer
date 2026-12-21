export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export enum Side {
  Left = 'left',
  Right = 'right',
}

export const tableGeometry = {
  nominalWidth: 280,
  minWidth: 200,
  maxWidth: 400,
  rowBaseWidth: 114,
  nameCharWidth: 7,
  typeCharWidth: 7,
  headerBaseWidth: 60,
  headerCharWidth: 8.5,
  headerHeight: 32,
  rowHeight: 32,
  groupPadding: 24,
  groupHeaderHeight: 36,
  clusterPadding: 14,
  clusterHeaderHeight: 22,
} as const

export type Positions = Map<string, Point>
