import { describe, expect, test } from 'bun:test'

import { createLibavoidRouter, loadAvoid } from '#src/adapters/libavoid/index'
import { computeMetrics } from '#src/features/layout/model/metrics/index'
import { getRouteLayout } from '#src/features/layout/model/routing/index'
import { parseDbml } from '#src/features/schema/index'

import { positionsOf } from './support'

describe('libavoid routing', () => {
  test('keeps the bundled routes when the nudged re-route has no fewer unrelated overlaps', async () => {
    const schema = parseDbml({
      name: 'wide-world-importers',
      source: await Bun.file(
        'fixtures/public/wide-world-importers.dbml',
      ).text(),
    })
    const positions = positionsOf({
      Cities: { x: 1752, y: 1688 },
      Countries: { x: 904, y: 1704 },
      DeliveryMethods: { x: 2224, y: 168 },
      Logs: { x: 3692, y: 0 },
      PaymentMethods: { x: 3192, y: 1872 },
      People: { x: 1328, y: 2712 },
      StateProvinces: { x: 1328, y: 1704 },
      SystemParameters: { x: 924, y: 1216 },
      TransactionTypes: { x: 3176, y: 376 },
      PurchaseOrderLines: { x: 2696, y: 3248 },
      PurchaseOrders: { x: 3176, y: 2712 },
      SupplierCategories: { x: 1864, y: 2640 },
      Suppliers: { x: 2224, y: 1704 },
      SupplierTransactions: { x: 2696, y: 1704 },
      BuyingGroups: { x: 1752, y: 0 },
      CustomerCategories: { x: 396, y: 168 },
      Customers: { x: 1298, y: 168 },
      CustomerTransactions: { x: 2696, y: 168 },
      InvoiceLines: { x: 2696, y: 2712 },
      Invoices: { x: 2260, y: 688 },
      OrderLines: { x: 0, y: 2640 },
      Orders: { x: 1328, y: 2080 },
      SpecialDeals: { x: 444, y: 376 },
      ColdRoomTemperatures: { x: 4104, y: 0 },
      Colors: { x: 0, y: 1704 },
      PackageTypes: { x: 444, y: 3248 },
      StockGroups: { x: 0, y: 376 },
      StockItemHoldings: { x: 0, y: 1216 },
      StockItems: { x: 396, y: 1704 },
      StockItemStockGroups: { x: 0, y: 1872 },
      StockItemTransactions: { x: 1752, y: 1216 },
      VehicleTemperatures: { x: 3192, y: 0 },
    })
    const route = getRouteLayout({
      routeEdges: createLibavoidRouter(await loadAvoid()).routeEdges,
    })
    const metrics = computeMetrics({
      schema,
      positions,
      edges: route({ schema, positions }),
    })

    expect(metrics.hard.sharedSegments).toBe(1)
    expect(metrics.soft.crossings).toBe(124)
  }, 30_000)
})
