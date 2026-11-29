import test from 'node:test';
import assert from 'node:assert/strict';
import { planProductionTransition } from './production-stage-policy.js';

const names = [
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

function stages(cursor = 0, started = false) {
  return names.map((label, position) => ({
    id: String(position + 101),
    label,
    position,
    status: position < cursor
      ? 'completed'
      : position === cursor && started
        ? 'in_progress'
        : 'pending'
  }));
}

function transition(overrides = {}) {
  return planProductionTransition({
    jobStatus: 'in_production',
    stages: stages(),
    action: 'start',
    stageId: '101',
    blocked: false,
    ...overrides
  });
}

test('first manufacturing stage may start', () => {
  const result = transition({ jobStatus: 'prepared' });

  assert.equal(result.stageStatus, 'in_progress');
  assert.equal(result.jobStatus, 'in_production');
  assert.equal(result.handover, false);
});

test('current started stage may complete', () => {
  const result = transition({
    stages: stages(2, true),
    action: 'complete',
    stageId: '103'
  });

  assert.equal(result.stageStatus, 'completed');
  assert.equal(result.handover, false);
  assert.equal(result.allStagesCompleted, false);
});

test('skipping, duplicate completion and foreign stage IDs fail', () => {
  assert.throws(() => transition({
    stageId: '105'
  }), { code: 'INVALID_STATE' });

  assert.throws(() => transition({
    stages: stages(2),
    stageId: '101',
    action: 'complete'
  }), { code: 'INVALID_STATE' });

  assert.throws(() => transition({
    stageId: '999'
  }), { code: 'NOT_FOUND' });

  assert.throws(() => transition({
    action: 'complete'
  }), { code: 'INVALID_STATE' });
});

test('final inspection does not trigger Warehouse handover', () => {
  const result = transition({
    stages: stages(8, true),
    stageId: '109',
    action: 'complete'
  });

  assert.equal(result.allStagesCompleted, true);
  assert.equal(result.jobStatus, 'in_production');
  assert.equal(result.handover, false);
});

test('explicit Complete JO permits handover only after nine stages', () => {
  const result = transition({
    stages: stages(9),
    action: 'complete_jo',
    stageId: undefined
  });

  assert.equal(result.jobStatus, 'ready_for_dispatch');
  assert.equal(result.handover, true);

  assert.throws(() => transition({
    stages: stages(8),
    action: 'complete_jo',
    stageId: undefined
  }), { code: 'INVALID_STATE' });
});

test('missing, extra or invalid stage records fail closed', () => {
  for (const records of [
    [],
    stages().slice(0, 8),
    [...stages(), {
      id: '110',
      position: 9,
      label: 'Unapproved stage',
      status: 'pending'
    }],
    stages().map((s, i) => i === 0 ? {
      ...s, label: 'Wrong stage'
    } : s)
  ]) {
    assert.throws(() => transition({
      stages: records
    }), { code: 'REFERENCE_DATA_MISSING' });
  }
});

test('nonsequential progress and duplicate identifiers fail', () => {
  const invalid = stages();
  invalid[3].status = 'completed';

  assert.throws(() => transition({
    stages: invalid
  }), { code: 'REFERENCE_DATA_MISSING' });

  const duplicates = stages();
  duplicates[1].id = duplicates[0].id;

  assert.throws(() => transition({
    stages: duplicates
  }), { code: 'INVALID_STATE' });
});

test('terminal Job Orders and blocked or unknown hold state fail', () => {
  for (const jobStatus of [
    'cancelled', 'ready_for_dispatch',
    'dispatched', 'delivered'
  ]) {
    assert.throws(() => transition({
      jobStatus
    }), { code: 'INVALID_STATE' });
  }

  for (const blocked of [true, null, undefined]) {
    assert.throws(() => transition({
      blocked
    }), { code: 'INVALID_STATE' });
  }
});


test('reverting a completed stage invalidates subsequent recorded progress', () => {
  const result = transition({
    stages: stages(4, true),
    action: 'revert',
    stageId: '103'
  });

  assert.deepEqual(result.affectedStageIds, ['103','104','105']);
  assert.equal(result.stageStatus, 'pending');
  assert.equal(result.handover, false);
  assert.equal(result.allStagesCompleted, false);
});

test('final inspection can be reverted before explicit JO completion', () => {
  const result = transition({
    stages: stages(9),
    action: 'revert',
    stageId: '109'
  });

  assert.deepEqual(result.affectedStageIds, ['109']);
  assert.equal(result.jobStatus, 'in_production');
});

test('pending, current unfinished and handed-over stages cannot be reverted', () => {
  for (const overrides of [
    {stages: stages(2), stageId:'103'},
    {stages: stages(2,true), stageId:'103'},
    {stages: stages(9), stageId:'109', jobStatus:'ready_for_dispatch'},
    {stages: stages(3), stageId:'101', blocked:true}
  ]) {
    assert.throws(() => transition({
      action:'revert',
      ...overrides
    }), {code:'INVALID_STATE'});
  }
});