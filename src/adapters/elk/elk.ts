import ELK, {
  type ElkExtendedEdge,
  type ElkNode,
  type ElkPort,
  type LayoutOptions,
} from 'elkjs/lib/elk.bundled.js'
import { sortBy } from 'es-toolkit'

import {
  getEndAnchors,
  getEndOffset,
  getTableHeight,
  getTableWidth,
  groupInsets,
  type Point,
  type Positions,
  Side,
} from '#src/features/layout/index'
import {
  getRefEndKey,
  type RefEnd,
  type Schema,
  type Table,
} from '#src/features/schema/index'
import type { StartLayouts } from '#src/ports'

const elk = new ELK()

const elkPortSides = {
  [Side.Left]: 'WEST',
  [Side.Right]: 'EAST',
} as const satisfies Record<Side, string>

const groupPadding = `[top=${groupInsets.top},left=${groupInsets.left},bottom=${groupInsets.bottom},right=${groupInsets.right}]`

export function createElkStartLayouts() {
  return {
    layered: layoutWithElkLayered,
    stress: layoutWithElkStress,
  } satisfies StartLayouts
}

async function layoutWithElkLayered(schema: Schema): Promise<Positions> {
  const tableNodes = new Map(
    schema.tables.map((table) => [table.id, getLayeredTableNode(table)]),
  )
  const portsById = new Map<string, LayeredPort>()
  const anchors = getEndAnchors(schema)

  for (const ref of schema.refs) {
    if (ref.source.tableId === ref.target.tableId) continue
    for (const { end, side } of [
      { end: ref.target, side: Side.Right },
      { end: ref.source, side: Side.Left },
    ])
      portsById.set(getPortId({ end, side }), {
        tableId: end.tableId,
        offset: getEndOffset({ anchors, end }),
        side,
      })
  }

  const ports = sortBy(
    [...portsById].map(([id, port]) => ({ id, ...port })),
    [(port) => port.offset, (port) => sideOrder[port.side]],
  )
  for (const [tableId, node] of tableNodes)
    node.ports = ports.flatMap(({ id, ...port }): ElkPort[] =>
      port.tableId === tableId
        ? [
            {
              id,
              width: 1,
              height: 1,
              x: port.side === Side.Left ? -1 : (node.width ?? 0),
              y: port.offset,
              layoutOptions: { 'elk.port.side': elkPortSides[port.side] },
            },
          ]
        : [],
    )

  const edges: ElkExtendedEdge[] = schema.refs
    .filter((ref) => ref.source.tableId !== ref.target.tableId)
    .map((ref) => ({
      id: ref.id,
      sources: [getPortId({ end: ref.target, side: Side.Right })],
      targets: [getPortId({ end: ref.source, side: Side.Left })],
    }))

  const layeredOptions: LayoutOptions = {
    'elk.algorithm': 'layered',
    'elk.direction': 'RIGHT',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.spacing.nodeNode': '60',
    'elk.layered.spacing.nodeNodeBetweenLayers': '120',
    'elk.layered.spacing.edgeNodeBetweenLayers': '30',
    'elk.spacing.componentComponent': '100',
  }
  const root: ElkNode = {
    id: 'root',
    layoutOptions: layeredOptions,
    children: getGroupedChildren({
      schema,
      tableNodes,
      layoutOptions: { ...layeredOptions, 'elk.padding': groupPadding },
    }),
    edges,
  }

  return getAbsolutePositions({
    root: await elk.layout(root),
    groupNodeIds: getGroupNodeIds(schema),
  })
}

async function layoutWithElkStress(schema: Schema): Promise<Positions> {
  const groupIdByTable = new Map(
    schema.tables.map((table) => [table.id, table.groupId]),
  )
  const tableNodes = new Map(
    schema.tables.map((table) => [
      table.id,
      {
        id: table.id,
        width: getTableWidth(table),
        height: getTableHeight(table),
      } satisfies ElkNode,
    ]),
  )
  const stressOptions: LayoutOptions = {
    'elk.algorithm': 'stress',
    'elk.stress.desiredEdgeLength': '420',
    'elk.randomSeed': '1',
  }

  const groupNodes = getGroupedChildren({
    schema,
    tableNodes,
    layoutOptions: { ...stressOptions, 'elk.padding': groupPadding },
  })
  for (const groupNode of groupNodes) {
    if (groupNode.children === undefined) continue
    const memberIds = new Set(groupNode.children.map((child) => child.id))
    groupNode.edges = schema.refs
      .filter((ref) =>
        memberIds.has(ref.source.tableId)
          ? memberIds.has(ref.target.tableId)
          : false,
      )
      .filter((ref) => ref.source.tableId !== ref.target.tableId)
      .map((ref) => ({
        id: ref.id,
        sources: [ref.source.tableId],
        targets: [ref.target.tableId],
      }))
  }

  const topLevelIdOf = (tableId: string) => {
    const groupId = groupIdByTable.get(tableId)
    return groupId === undefined ? tableId : getGroupNodeId(groupId)
  }
  const liftedPairs = new Set<string>()
  const liftedEdges: ElkExtendedEdge[] = schema.refs.flatMap((ref) => {
    const source = topLevelIdOf(ref.source.tableId)
    const target = topLevelIdOf(ref.target.tableId)
    const key = [source, target].toSorted().join('|')
    if (source === target || liftedPairs.has(key)) return []
    liftedPairs.add(key)
    return [
      {
        id: `lifted-${liftedPairs.size}`,
        sources: [source],
        targets: [target],
      },
    ]
  })

  const stressed = await elk.layout({
    id: 'root',
    layoutOptions: stressOptions,
    children: groupNodes,
    edges: liftedEdges,
  })

  const separated = await removeOverlaps(stressed)
  return getAbsolutePositions({
    root: separated,
    groupNodeIds: getGroupNodeIds(schema),
  })
}

async function removeOverlaps(root: ElkNode): Promise<ElkNode> {
  const children = await Promise.all(
    (root.children ?? []).map(async (child) => {
      if (child.children === undefined || child.children.length === 0)
        return child
      const inner: ElkNode = await elk.layout({
        id: child.id,
        layoutOptions: {
          'elk.algorithm': 'sporeOverlap',
          'elk.spacing.nodeNode': '60',
          'elk.padding': groupPadding,
        },
        children: child.children,
      })
      return {
        ...child,
        width: inner.width ?? 0,
        height: inner.height ?? 0,
        children: inner.children ?? [],
      }
    }),
  )
  return elk.layout({
    id: root.id,
    layoutOptions: {
      'elk.algorithm': 'sporeOverlap',
      'elk.spacing.nodeNode': '100',
      'elk.hierarchyHandling': 'SEPARATE_CHILDREN',
    },
    children: children.map((child) => ({
      ...child,
      layoutOptions: { 'elk.algorithm': 'fixed' },
    })),
  })
}

interface GetGroupedChildrenInput {
  schema: Schema
  tableNodes: Map<string, ElkNode>
  layoutOptions: LayoutOptions
}

function getGroupedChildren({
  schema,
  tableNodes,
  layoutOptions,
}: GetGroupedChildrenInput): ElkNode[] {
  const groupNodes = schema.groups.map((group) => ({
    id: getGroupNodeId(group.id),
    layoutOptions,
    children: group.tableIds.flatMap(
      (tableId) => tableNodes.get(tableId) ?? [],
    ),
  }))
  const ungrouped = schema.tables
    .filter((table) => table.groupId === undefined)
    .flatMap((table) => tableNodes.get(table.id) ?? [])
  return [...groupNodes, ...ungrouped]
}

function getLayeredTableNode(table: Table): ElkNode {
  return {
    id: table.id,
    width: getTableWidth(table),
    height: getTableHeight(table),
    layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
  }
}

interface LayeredPort {
  tableId: string
  offset: number
  side: Side
}

const sideOrder = {
  [Side.Left]: 0,
  [Side.Right]: 1,
} as const satisfies Record<Side, number>

interface GetPortIdInput {
  end: RefEnd
  side: Side
}

function getPortId({ end, side }: GetPortIdInput) {
  return `${getRefEndKey(end)}#${side}`
}

function getGroupNodeId(groupId: string) {
  return `group:${groupId}`
}

function getGroupNodeIds(schema: Schema) {
  return new Set(schema.groups.map((group) => getGroupNodeId(group.id)))
}

interface VisitNodeInput {
  node: ElkNode
  offset: Point
}

interface GetAbsolutePositionsInput {
  root: ElkNode
  groupNodeIds: Set<string>
}

function getAbsolutePositions({
  root,
  groupNodeIds,
}: GetAbsolutePositionsInput): Positions {
  const positions: Positions = new Map()

  function visit({ node, offset }: VisitNodeInput) {
    for (const child of node.children ?? []) {
      const position = {
        x: offset.x + (child.x ?? 0),
        y: offset.y + (child.y ?? 0),
      }
      if (groupNodeIds.has(child.id)) visit({ node: child, offset: position })
      else positions.set(child.id, position)
    }
  }

  visit({ node: root, offset: { x: 0, y: 0 } })
  return positions
}
