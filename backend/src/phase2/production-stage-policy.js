import { id, requireThat } from './core.js';

const STAGES = [
  'Molding',
  'Cutting of Steel Plate',
  'Spotting of Filter Core',
  'Assembling',
  'Inserting of Filter Media',
  'Trimming',
  'Top/Bottom Cap Sealing (Heating)',
  'Gasket / O-Ring Fitting',
  'Quality / Product Inspection'
];

export const PRODUCTION_STAGE_NAMES = Object.freeze([...STAGES]);

export function validateProductionStageCatalog(catalog) {
  requireThat(Array.isArray(catalog),'REFERENCE_DATA_MISSING');

  const stages = catalog.map(stage => ({
    id:stage.stage_id,
    label:stage.stage_name,
    position:Number(stage.stage_order)-1,
    status:'pending'
  }));

  requireThat(
    catalog.every(stage => Number(stage.is_active) === 1) &&
    stages.every(stage => id(stage.id)) &&
    new Set(stages.map(stage => stage.id)).size === STAGES.length &&
    progress(stages).stageCoverage === 'valid',
    'REFERENCE_DATA_MISSING'
  );

  return catalog;
}

export function progress(stages) {
  const valid = stages.length === STAGES.length &&
    stages.every((s, index) =>
      Number(s.position) === index &&
      s.label === STAGES[index] &&
      ['pending', 'in_progress', 'completed'].includes(s.status));

  const unavailable = {
    currentStageCursor: null,
    currentStageLabel: null,
    stageCoverage: 'incomplete_or_invalid',
    allStagesCompleted: false
  };

  if (!valid) return unavailable;

  const next = stages.findIndex(s => s.status !== 'completed');
  const cursor = next === -1 ? STAGES.length : next;

  if (next !== -1 &&
      stages.slice(next + 1).some(s => s.status !== 'pending')) {
    return unavailable;
  }

  return {
    currentStageCursor: cursor,
    currentStageLabel: STAGES[cursor] ?? null,
    stageCoverage: 'valid',
    allStagesCompleted: cursor === STAGES.length
  };
}

/**
 * Pure transition policy. No database access.
 * The calling service must authenticate the actor, lock the
 * Job Order and verify its actual hold state before invocation.
 */
export function planProductionTransition({
  jobStatus,
  stages,
  action,
  stageId,
  blocked
}) {
  requireThat(
    ['start', 'complete', 'revert', 'complete_jo'].includes(action)
  );

  requireThat(
    ['prepared', 'in_production'].includes(jobStatus),
    'INVALID_STATE'
  );

  // Unknown hold state must not authorize a mutation.
  requireThat(blocked === false, 'INVALID_STATE');

  requireThat(Array.isArray(stages), 'INVALID_STATE');

  const state = progress(stages);

  requireThat(
    state.stageCoverage === 'valid',
    'REFERENCE_DATA_MISSING'
  );

  requireThat(
    stages.every(stage => id(stage.id)) &&
    new Set(stages.map(stage => stage.id)).size === STAGES.length,
    'INVALID_STATE'
  );

  if (jobStatus === 'prepared') {
    requireThat(
      stages.every(stage => stage.status === 'pending'),
      'INVALID_STATE'
    );
  }

  if (action === 'complete_jo') {
    requireThat(stageId === undefined);

    requireThat(
      jobStatus === 'in_production' &&
      state.allStagesCompleted,
      'INVALID_STATE'
    );

    return {
      action,
      jobStatus: 'ready_for_dispatch',
      handover: true
    };
  }

  requireThat(id(stageId));

  const index = stages.findIndex(stage => stage.id === stageId);

  requireThat(index >= 0, 'NOT_FOUND');

  if (action === 'revert') {
    requireThat(
      jobStatus === 'in_production' &&
      stages[index].status === 'completed',
      'INVALID_STATE'
    );

    return {
      action,
      stageId,
      stageStatus: 'pending',
      jobStatus: 'in_production',
      affectedStageIds: stages
        .slice(index)
        .filter(stage => stage.status !== 'pending')
        .map(stage => stage.id),
      allStagesCompleted: false,
      handover: false
    };
  }

  requireThat(
    !state.allStagesCompleted &&
    index === state.currentStageCursor,
    'INVALID_STATE'
  );

  const stage = stages[index];

  if (action === 'start') {
    requireThat(stage.status === 'pending', 'INVALID_STATE');

    return {
      action,
      stageId,
      stageStatus: 'in_progress',
      jobStatus: 'in_production',
      handover: false
    };
  }

  requireThat(
    jobStatus === 'in_production' &&
    stage.status === 'in_progress',
    'INVALID_STATE'
  );

  return {
    action,
    stageId,
    stageStatus: 'completed',
    jobStatus: 'in_production',
    allStagesCompleted: index === STAGES.length - 1,
    handover: false
  };
}
