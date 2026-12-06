import { api, queryString } from './client';

export function productionJobOrdersPath(filters = {}) {
  return `/api/production/job-orders?${queryString(filters)}`;
}

export function listProductionJobOrders(filters = {}, signal) {
  return api(productionJobOrdersPath(filters), { signal });
}

export function validateProductionMonitoringPage(data, pageSize) {
  if (!data || !Array.isArray(data.items) ||
      !Number.isSafeInteger(data.total) || data.total < 0 ||
      !Number.isInteger(data.page) || data.page < 1 || data.pageSize !== pageSize ||
      data.page > Math.max(1, Math.ceil(data.total / pageSize)) ||
      data.items.length !== Math.min(pageSize, Math.max(0, data.total - (data.page - 1) * pageSize)) ||
      data.items.some(item => !item || typeof item.id !== 'string' ||
        !/^[1-9]\d{0,19}$/.test(item.id) || BigInt(item.id) > 18446744073709551615n) ||
      new Set(data.items.map(item => item.id)).size !== data.items.length) {
    throw new Error('Invalid production page response.');
  }
  return data;
}

export function getProductionJobOrder(id, signal) {
  return api(`/api/production/job-orders/${encodeURIComponent(id)}`, { signal });
}

function stringId(value) { return value == null ? value : String(value); }

function normalizeStagePosition(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }

  return /^[0-8]$/.test(String(value))
    ? Number(value)
    : null;
}

export function mapProductionJobOrder(jobOrder) {
  if (!jobOrder) return null;
  return {
    ...jobOrder,
    id: stringId(jobOrder.id), orderId: stringId(jobOrder.orderId), clientId: stringId(jobOrder.clientId),
    orderItemId: stringId(jobOrder.orderItemId), specificationId: stringId(jobOrder.specificationId),
    acceptedQuotationId: stringId(jobOrder.acceptedQuotationId), purchaseOrderId: stringId(jobOrder.purchaseOrderId),
    stages: Array.isArray(jobOrder.stages)
      ? jobOrder.stages.map(stage => ({
          ...stage,
          position: normalizeStagePosition(stage?.position)
        }))
      : jobOrder.stages,
    productionEvents: Array.isArray(jobOrder.productionEvents)
      ? jobOrder.productionEvents.map(event => ({
          ...event,
          stagePosition: normalizeStagePosition(event?.stagePosition)
        }))
      : jobOrder.productionEvents,
    quantity: Number(jobOrder.quantity),
    currentStageCursor: jobOrder.currentStageCursor == null
      ? null
      : /^[0-9]$/.test(String(jobOrder.currentStageCursor))
        ? Number(jobOrder.currentStageCursor) : null,
    paused: [true,1,'1'].includes(jobOrder.paused)
      ? true
      : [false,0,'0'].includes(jobOrder.paused) ? false : null,
  };
}


export function getProductionDashboard(signal) {
  return api('/api/production/dashboard', { signal });
}

export function updateProductionStage(jobOrderId, stageId, action, reason, holdReason) {
  return api(
    `/api/phase2/production/job-orders/${encodeURIComponent(jobOrderId)}/stages`,
    {
      method: 'POST',
      body: {
        stageId, action,
        ...(reason === undefined ? {} : { reason }),
        ...(holdReason === undefined ? {} : { holdReason })
      }
    }
  );
}

export function completeProductionJobOrder(jobOrderId) {
  return api(
    `/api/phase2/production/job-orders/${encodeURIComponent(jobOrderId)}/complete`,
    { method: 'POST', body: {} }
  );
}

export function productionMutationReady(record, role, readOnly, resume = false) {
  return Boolean(
    !readOnly &&
    ['production','admin'].includes(role) &&
    record &&
    ['prepared','in_production'].includes(record.status) &&
    record.stageCoverage === 'valid' &&
    record.paused === false &&
    record.manualHold === resume &&
    Number.isInteger(record.currentStageCursor) &&
    record.currentStageCursor >= 0 &&
    record.currentStageCursor <= 9 &&
    Array.isArray(record.stages) &&
    record.stages.length === 9 &&
    record.stages.every((stage, index) =>
      stage.position === index &&
      typeof stage.id === 'string' &&
      /^[1-9]\d{0,19}$/.test(stage.id) &&
      Number(stage.active) === 1 &&
      ['pending','in_progress','completed'].includes(stage.status)
    ) &&
    new Set(record.stages.map(stage => stage.id)).size === 9 &&
    record.stages.every((stage, index) =>
      index < record.currentStageCursor
        ? stage.status === 'completed'
        : index === record.currentStageCursor
          ? ['pending','in_progress'].includes(stage.status)
          : stage.status === 'pending'
    ) &&
    (record.status !== 'prepared' ||
      record.stages.every(stage => stage.status === 'pending')) &&
    record.allStagesCompleted === (record.currentStageCursor === 9)
  );
}

export function productionStageAction(record, position, action, role, readOnly) {
  if (!productionMutationReady(
    record, role, readOnly, action === 'resume'
  )) return null;

  if (action === 'complete_jo') {
    return record.status === 'in_production' &&
      record.allStagesCompleted === true
      ? { action: 'complete_jo' } : null;
  }

  const stage = record.stages[position];
  if (!stage) return null;

  if (action === 'revert') {
    return stage.status === 'completed'
      ? { action, stageId: stage.id } : null;
  }

  if (position !== record.currentStageCursor) return null;

  if (action === 'start') {
    return stage.status === 'pending'
      ? {action,stageId:stage.id} : null;
  }

  if (action === 'hold' || action === 'complete') {
    return record.status === 'in_production' &&
      stage.status === 'in_progress'
      ? {action,stageId:stage.id} : null;
  }

  if (action === 'resume') {
    return record.status === 'in_production' &&
      stage.status === 'in_progress' &&
      record.manualHoldStageId === stage.id
      ? {action,stageId:stage.id} : null;
  }

  if (action === 'advance') {
    return {
      stageId: stage.id,
      action: stage.status === 'pending' ? 'advance' : 'complete'
    };
  }

  return null;
}

export async function getOperationsProductionSummary(signal) {
  const data = await api(
    '/api/phase2/operations/production/summary',
    { signal }
  );

  const result = {};

  for (const key of [
    'activeJobs', 'inProgress', 'overdue', 'completedJobs'
  ]) {
    const value = data?.[key];

    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error('Invalid production summary response.');
    }

    result[key] = value;
  }

  return result;
}
