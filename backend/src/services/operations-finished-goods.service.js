import {
  validateFinishedGoodsFilters,
  loadFinishedGoodsActivity,
  buildFinishedGoodsResponse
} from './finished-goods-read.service.js';

import {
  includeCompletedSalesGoods
} from './sales-finished-goods-activity.js';

import {
  readWarehouseSnapshot
} from './warehouse-read-snapshot.js';

import { ok, failure, rows } from '../phase2/core.js';

export function normalizeOperationsFinishedGoods(data) {
  return {
    ...data,
    items: data.items.map(item => ({
      id: item.id,
      originalId: item.originalId ?? item.id,
      source: item.source,
      itemCode: item.itemCode ?? '',
      enterFilPN: item.enterFilPN ?? '',
      itemName: item.itemName ?? '',
      clientId: item.clientId,
      client: item.client,
      filterTypeId: item.filterTypeId,
      filterTypeLabel: item.filterTypeLabel,
      demand: item.demand ?? null,
      fulfillment: item.fulfillment,
      outstandingQuantity: item.outstandingQuantity,
      fulfillmentStatus: item.fulfillmentStatus,
      qtyInStock: item.source === 'completed-job'
        ? null : item.qtyInStock ?? null,
      quantityStatus: item.source === 'completed-job'
        ? 'unknown' : item.quantityStatus ?? 'unknown',
      bufferMin: item.source === 'completed-job'
        ? null : item.bufferMin ?? null,
      thresholdStatus: item.source === 'completed-job'
        ? 'unknown' : item.thresholdStatus ?? 'unknown'
    }))
  };
}

export function createOperationsFinishedGoodsService({
  accessRole = 'operations',
  db,
  loadActivity = loadFinishedGoodsActivity,
  includeCompleted = includeCompletedSalesGoods,
  snapshot = readWarehouseSnapshot
}) {
  return {
    async list(actor, query = {}) {
      if (
        actor?.accountType !== 'employee' ||
        actor.roleCode !== accessRole || !['operations', 'warehouse'].includes(accessRole)
      ) {
        return { success: false, code: 'FORBIDDEN' };
      }

      const filters = validateFinishedGoodsFilters(query);

      if (!filters) {
        return {
          success: false,
          code: 'VALIDATION_ERROR'
        };
      }

      try {
        return await snapshot(db, async connection => {
          const activity = await loadActivity(
            connection,
            async (conn, sql, params) => {
              if (sql.includes('FROM inquiry i')) {
                const anchor = "WHERE i.status <> 'archived'";
                if (!sql.includes(anchor)) {
                  throw new Error('Missing inquiry scope');
                }
                sql = sql.replace(
                  anchor,
                  "WHERE i.status NOT IN ('archived','rejected','cancelled')"
                );
              }
              return rows(conn, sql, params);
            },
            { manilaDates: true }
          );

          const eligible = {
            ...activity,
            orders: activity.orders.filter(order =>
              !order.archived &&
              !['rejected', 'archived', 'cancelled']
                .includes(order.status)
            )
          };

          const merged = await includeCompleted(
            connection, eligible, { operationsScope: true, activeInventory: true }
          );

          const eligibleIds = new Set(
            eligible.orders.map(order => String(order.id))
          );

          const restricted = {
            ...merged,
            items: merged.items.filter(item =>
              item.source !== 'completed-job' ||
              eligibleIds.has(String(item.orderId))
            )
          };

          return ok(buildFinishedGoodsResponse(
            normalizeOperationsFinishedGoods(restricted),
            filters
          ));
        });
      } catch (error) {
        return failure(error);
      }
    }
  };
}
