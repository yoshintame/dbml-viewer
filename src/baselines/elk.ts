import ELK, {
  type ElkExtendedEdge,
  type ElkNode,
  type ElkPort,
  type LayoutOptions,
} from 'elkjs/lib/elk.bundled.js'

import {
  getFieldRowOffset,
  getTableHeight,
  getTableWidth,
  type Positions,
  tableGeometry,
} from '#src/geometry/index'
import type { Schema, Table } from '#src/schema/index'

const elk = new ELK()

const groupPadding = `[top=${tableGeometry.groupPadding + tableGeometry.groupHeaderHeight},left=${tableGeometry.groupPadding},bottom=${tableGeometry.groupPadding},right=${tableGeometry.groupPadding}]`

export async function layoutWithElkLayered(schema: Schema): Promise<Positions> {
  const tablesById = new Map(schema.tables.map((table) => [table.id, table]))
  const tableNodes = new Map(
    schema.tables.map((table) => [table.id, getLayeredTableNode(table)]),
  )
  const portIds = new Set<string>()

  for (const ref of schema.refs) {
    if (ref.source.tableId === ref.target.tableId) continue
    portIds.add(getPortId(ref.target.tableId, ref.target.fieldIndex, 'east'))
    portIds.add(getPortId(ref.source.tableId, ref.source.fieldIndex, 'west'))
  }

  for (const [tableId, node] of tableNodes) {
    const table = tablesById.get(tableId)
    if (table === undefined) continue
    node.ports = table.fields.flatMap((_, fieldIndex) =>
      (['west', 'east'] as const).flatMap((side) => {
        const id = getPortId(tableId, fieldIndex, side)
        if (!portIds.has(id)) return []
        const port: ElkPort = {
          id,
          width: 1,
          height: 1,
          x: side === 'west' ? -1 : (node.width ?? 0),
          y: getFieldRowOffset(fieldIndex),
          layoutOptions: { 'elk.port.side': side === 'west' ? 'WEST' : 'EAST' },
        }
        return [port]
      }),
    )
  }

  const edges: ElkExtendedEdge[] = schema.refs
    .filter((ref) => ref.source.tableId !== ref.target.tableId)
    .map((ref) => ({
      id: ref.id,
      sources: [getPortId(ref.target.tableId, ref.target.fieldIndex, 'east')],
      targets: [getPortId(ref.source.tableId, ref.source.fieldIndex, 'west')],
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

  return getAbsolutePositions(await elk.layout(root))
}

export async function layoutWithElkStress(schema: Schema): Promise<Positions> {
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
  return getAbsolutePositions(separated)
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

function getPortId(tableId: string, fieldIndex: number, side: 'west' | 'east') {
  return `${tableId}#${fieldIndex}#${side}`
}

function getGroupNodeId(groupId: string) {
  return `group:${groupId}`
}

function getAbsolutePositions(root: ElkNode): Positions {
  const positions: Positions = new Map()

  function visit(node: ElkNode, offsetX: number, offsetY: number) {
    for (const child of node.children ?? []) {
      const x = offsetX + (child.x ?? 0)
      const y = offsetY + (child.y ?? 0)
      if (child.id.startsWith('group:')) visit(child, x, y)
      else positions.set(child.id, { x, y })
    }
  }

  visit(root, 0, 0)
  return positions
}
