import { notifyProductionEvent } from './production-notifications.js';
import {
  ok, rows, one, id, text, object, requireThat,
  transaction, inquiryFor, lockInquiry, changed,
  insert, audit
} from './core.js';

import {
  planProductionTransition
} from './production-stage-policy.js';

const HOLD_REASONS = new Set([
  'end_of_workday',
  'scheduled_break',
  'equipment_issue',
  'material_shortage',
  'other'
]);

async function applyTransition(
  c, actor, target, action, stageId, reason,
  holdReason = null
) {
  requireThat(id(target));

  const inquiryId = await inquiryFor(
    c, 'job_order', 'jo_id', target
  );

  // All Production mutations use the existing inquiry lock order.
  const inquiry = await lockInquiry(c, inquiryId);

  const job = await one(c, `
    SELECT CAST(jo_id AS CHAR) id,jo_no reference,
      status,completed_at,archived_at,
      CAST(delivery_method_id AS CHAR) deliveryMethodId,
      po_verified,specs_verified,terms_verified
    FROM job_order WHERE jo_id=? FOR UPDATE
  `, [target]);

  requireThat(job, 'NOT_FOUND');

  const jobReference = job.reference ?? `JO ID ${target}`;

  requireThat(
    job.archived_at == null &&
    job.completed_at == null,
    'INVALID_STATE'
  );

  requireThat(
    (job.status === 'prepared' && inquiry.status === 'jo') ||
    (job.status === 'in_production' && inquiry.status === 'in_production'),
    'INVALID_STATE'
  );

  // Current Sales workflow creates one JO per PO.
  // Do not change an entire inquiry with ambiguous JO ownership.
  const relatedJobs = await rows(c, `
    SELECT CAST(j.jo_id AS CHAR) id
    FROM job_order j
    JOIN purchase_order p ON p.po_id=j.po_id
    JOIN quotation q ON q.quotation_id=p.quotation_id
    WHERE q.inquiry_id=? AND j.status<>'cancelled'
    ORDER BY j.jo_id FOR SHARE
  `, [inquiryId]);

  requireThat(
    relatedJobs.length === 1 &&
    relatedJobs[0].id === target,
    'INVALID_STATE'
  );

  const delivery = await one(c, `
    SELECT delivery_id FROM delivery
    WHERE jo_id=? AND status<>'cancelled'
    LIMIT 1 FOR UPDATE
  `, [target]);

  requireThat(!delivery, 'INVALID_STATE');

  // Any shortage not explicitly resolved remains a blocker.
  const unresolved = await one(c, `
    SELECT report_id FROM material_shortage_report
    WHERE jo_id=?
      AND NOT (status='resolved' AND resolved_at IS NOT NULL)
    LIMIT 1 FOR UPDATE
  `, [target]);

  const stages = await rows(c, `
    SELECT CAST(js.jo_stage_id AS CHAR) id,
      s.stage_name label,
      s.stage_order-1 position,
      s.is_active active,
      js.status,
      (
        SELECT e.action
        FROM production_stage_event e
        WHERE e.jo_stage_id=js.jo_stage_id
        ORDER BY e.occurred_at DESC,e.stage_event_id DESC
        LIMIT 1 FOR UPDATE
      ) latestStageAction
    FROM job_order_stage js
    JOIN production_stage s ON s.stage_id=js.stage_id
    WHERE js.jo_id=?
    ORDER BY s.stage_order FOR UPDATE
  `, [target]);

  requireThat(
    stages.every(stage => Number(stage.active) === 1),
    'REFERENCE_DATA_MISSING'
  );

  const heldStages = stages.filter(
    stage => stage.latestStageAction === 'held'
  );

  requireThat(
    heldStages.length <= 1 &&
    heldStages.every(stage => stage.status === 'in_progress'),
    'INVALID_STATE'
  );

  if (action === 'hold' || action === 'resume') {

    // Reuse the existing policy to validate the current
    // started stage without actually completing it.
    planProductionTransition({
      jobStatus: job.status,
      stages,
      action: 'complete',
      stageId,
      blocked: Boolean(unresolved)
    });

    if (action === 'hold') {
      requireThat(heldStages.length === 0, 'INVALID_STATE');

      requireThat(
        HOLD_REASONS.has(holdReason) &&
        typeof reason === 'string' &&
        reason.trim().length > 0,
        'VALIDATION_ERROR'
      );
    } else {
      requireThat(
        heldStages.length === 1 &&
        heldStages[0].id === stageId,
        'INVALID_STATE'
      );
    }

    const eventAction = action === 'hold'
      ? 'held' : 'resumed';

    const eventReason = action === 'hold'
      ? holdReason + ': ' + reason
      : reason;

    const eventId = await insert(c, `
      INSERT INTO production_stage_event
        (jo_stage_id,action,reason,performed_by_user_id,occurred_at)
      VALUES (?,?,?,?,UTC_TIMESTAMP(3))
    `, [
      stageId,eventAction,eventReason,actor.userId
    ]);

    await audit(
      c,actor,
      action === 'hold'
        ? 'production.stage_held'
        : 'production.stage_resumed',
      'job_order_stage',
      stageId,
      {
        status:'in_progress',
        manualHold:action === 'resume'
      },
      {
        status:'in_progress',
        manualHold:action === 'hold',
        jobOrderId:target,
        eventId,
        holdReason,
        notes:reason
      },
      eventReason
    );

    return ok({
      id:stageId,
      jobOrderId:target,
      action,
      stageStatus:'in_progress',
      status:'in_production',
      manualHold:action === 'hold',
      allStagesCompleted:false,
      handover:false
    });
  }

  // Manual holds block every ordinary transition.
  requireThat(heldStages.length === 0,'INVALID_STATE');

  // Resolve the requested action from locked database state.
  const initialAction = action === 'advance'
    ? stages.find(stage => stage.id === stageId)?.status === 'pending'
      ? 'start' : 'complete'
    : action;

  const plan = planProductionTransition({
    jobStatus: job.status,
    stages,
    action: initialAction,
    stageId,
    blocked: Boolean(unresolved)
  });

  if (action === 'revert') {
    requireThat(typeof reason === 'string' && reason.trim(), 'VALIDATION_ERROR');

    for (const affectedId of plan.affectedStageIds) {
      const previous = stages.find(stage => stage.id === affectedId);

      await changed(c, `
        UPDATE job_order_stage
        SET status='pending',
            started_at=NULL,
            completed_at=NULL,
            reverted_count=reverted_count+1,
            marked_by_user_id=?
        WHERE jo_stage_id=? AND jo_id=?
          AND status=?
      `, [actor.userId, affectedId, target, previous.status]);

      await insert(c, `
        INSERT INTO production_stage_event
          (jo_stage_id,action,reason,performed_by_user_id)
        VALUES (?,?,?,?)
      `, [affectedId, 'reverted', reason, actor.userId]);

      await audit(c, actor,
        'production.stage_changed',
        'job_order_stage',
        affectedId,
        { status: previous.status },
        {
          status: 'pending',
          action: 'revert',
          jobOrderId: target,
          requestedStageId: stageId
        },
        reason
      );
    }

    const revertedStage = stages.find(s => s.id === stageId);

    await notifyProductionEvent(
      c,'stage_reverted',
      `${jobReference}: ${revertedStage.label} reverted. Subsequent affected stages require completion.`
    );

    return ok({
      id: stageId,
      jobOrderId: target,
      action: 'revert',
      stageStatus: 'pending',
      status: 'in_production',
      affectedStageIds: plan.affectedStageIds,
      allStagesCompleted: false,
      handover: false
    });
  }

  const validateHandover = async () => {
    requireThat(
      [job.po_verified, job.specs_verified, job.terms_verified]
        .every(flag => Number(flag) === 1),
      'INVALID_STATE'
    );

    const items = await rows(c, `
      SELECT CAST(jo_item_id AS CHAR) id,
        CAST(quantity AS CHAR) quantity
      FROM job_order_item WHERE jo_id=?
      ORDER BY jo_item_id FOR SHARE
    `, [target]);

    requireThat(items.length > 0, 'INVALID_STATE');

    requireThat(
      items.every(item =>
        id(item.id) &&
        typeof item.quantity === 'string' &&
        /^[1-9][0-9]*$/.test(item.quantity) &&
        Number.isSafeInteger(Number(item.quantity))
      ),
      'INVALID_STATE'
    );

    requireThat(
      new Set(items.map(item => item.id)).size === items.length,
      'INVALID_STATE'
    );

    requireThat(
      id(job.deliveryMethodId),
      'REFERENCE_DATA_MISSING'
    );

    const method = await one(c, `
      SELECT delivery_method_id FROM delivery_method
      WHERE delivery_method_id=? AND is_active=1
      FOR SHARE
    `, [job.deliveryMethodId]);

    requireThat(method, 'REFERENCE_DATA_MISSING');

    return { methodId: job.deliveryMethodId, items };

  };

  const persistHandover = async (shipment) => {
    await changed(c, `
      UPDATE job_order
      SET status='ready_for_dispatch',
          completed_at=UTC_TIMESTAMP(3)
      WHERE jo_id=? AND status='in_production'
        AND completed_at IS NULL
        AND archived_at IS NULL
    `, [target]);

    await changed(c, `
      UPDATE inquiry SET status='ready_for_dispatch'
      WHERE inquiry_id=? AND status='in_production'
    `, [inquiryId]);

    await audit(c, actor,
      'production.job_order_completed', 'job_order', target,
      { status: job.status },
      { status: 'ready_for_dispatch', inquiryId }
    );

    // The existing Warehouse scanner reads pending deliveries.
    // Create its input from the verified JO within this transaction.
    const deliveryId = await insert(c, `
      INSERT INTO delivery
        (jo_id,delivery_method_id,status)
      VALUES (?,?,'pending')
    `, [target, shipment.methodId]);

    for (const item of shipment.items) {
      await insert(c, `
        INSERT INTO delivery_item
          (delivery_id,jo_item_id,quantity)
        VALUES (?,?,?)
      `, [deliveryId, item.id, Number(item.quantity)]);
    }

    await audit(c, actor,
      'delivery.created', 'delivery', deliveryId, null,
      { jobOrderId: target, inquiryId, warehouseHandover: true }
    );

    await notifyProductionEvent(
      c,'job_order_completed',
      `${jobReference}: Production completed. Ready for Warehouse dispatch preparation.`
    );

  };

  if (action === 'complete_jo') {
    const shipment = await validateHandover();
    await persistHandover(shipment);

    return ok({
      id: target,
      action: 'complete_jo',
      status: 'ready_for_dispatch',
      handover: true
    });
  }

  const steps = [plan];

  // Validate both transitions before performing any writes.
  if (action === 'advance' && plan.action === 'start') {
    const projectedStages = stages.map(stage =>
      stage.id === stageId
        ? { ...stage, status: 'in_progress' }
        : stage
    );

    steps.push(planProductionTransition({
      jobStatus: plan.jobStatus,
      stages: projectedStages,
      action: 'complete',
      stageId,
      blocked: Boolean(unresolved)
    }));
  }

  const finalPlan = steps[steps.length - 1];
  const automaticHandover = finalPlan.allStagesCompleted === true;

  // Check existing JO completion requirements before stage writes.
  const handoverShipment = automaticHandover
    ? await validateHandover()
    : null;

  let previousStage = stages.find(s => s.id === stageId);
  let previousJobStatus = job.status;

  // Both steps execute inside the existing authenticated transaction.
  for (const plan of steps) {
    const action = plan.action;


    if (action === 'start') {
      await changed(c, `
        UPDATE job_order_stage
        SET status='in_progress',
            started_at=UTC_TIMESTAMP(3),
            completed_at=NULL,
            marked_by_user_id=?
        WHERE jo_stage_id=? AND jo_id=?
          AND status='pending'
      `, [actor.userId, stageId, target]);
    } else {
      await changed(c, `
        UPDATE job_order_stage
        SET status='completed',
            completed_at=UTC_TIMESTAMP(3),
            marked_by_user_id=?
        WHERE jo_stage_id=? AND jo_id=?
          AND status='in_progress'
      `, [actor.userId, stageId, target]);
    }

    if (previousJobStatus === 'prepared') {
      await changed(c, `
        UPDATE job_order SET status='in_production'
        WHERE jo_id=? AND status='prepared'
      `, [target]);

      await changed(c, `
        UPDATE inquiry SET status='in_production'
        WHERE inquiry_id=? AND status='jo'
      `, [inquiryId]);
    }

    await insert(c, `
      INSERT INTO production_stage_event
        (jo_stage_id,action,reason,performed_by_user_id)
      VALUES (?,?,?,?)
    `, [
      stageId,
      action === 'start' ? 'started' : 'completed',
      reason,
      actor.userId
    ]);

    await audit(c, actor,
      'production.stage_changed', 'job_order_stage', stageId,
      { status: previousStage.status },
      { status: plan.stageStatus, jobOrderId: target, action },
      reason
    );

    if (action === 'complete') {
      const allDone = plan.allStagesCompleted === true;

      await notifyProductionEvent(
        c,
        allDone ? 'all_stages_completed' : 'stage_completed',
        allDone
          ? `${jobReference}: All nine stages completed.`
          : `${jobReference}: ${previousStage.label} completed.`,
        {excludeUserId:actor.userId,excludeRole:actor.roleCode}
      );
    }

    previousStage = {
      ...previousStage,
      status: plan.stageStatus
    };

    previousJobStatus = plan.jobStatus;
  }

  // Final stage and Warehouse handover commit together.
  if (automaticHandover) await persistHandover(handoverShipment);

  return ok({
    id: stageId,
    jobOrderId: target,
    action,
    stageStatus: finalPlan.stageStatus,
    status: automaticHandover ? 'ready_for_dispatch' : 'in_production',
    allStagesCompleted: finalPlan.allStagesCompleted === true,
    handover: automaticHandover
  });
}

export function createProductionTransitionMethods(db) {
  return {
    stage: (actor, target, body) =>
      transaction(db, actor, ['production','admin'], async (c, a) => {
        object(body, ['stageId','action','reason','holdReason']);

        requireThat([
          'start','complete','revert','advance','hold','resume'
        ].includes(body.action));

        if (body.action === 'hold') {
          requireThat(HOLD_REASONS.has(body.holdReason));

          requireThat(
            typeof body.reason === 'string' &&
            body.reason.trim().length > 0
          );
        } else {
          requireThat(body.holdReason === undefined);
        }
        requireThat(id(body.stageId));

        const reason = body.action === 'hold'
          ? text(body.reason,500)
          : body.action === 'revert'
          ? text(body.reason)
          : body.reason == null
            ? null : text(body.reason);

        return applyTransition(
          c, a, target, body.action, body.stageId,
          reason, body.holdReason ?? null
        );
      }),

    completeJobOrder: (actor, target, body) =>
      transaction(db, actor, ['production','admin'], async (c, a) => {
        object(body, []);

        return applyTransition(
          c, a, target, 'complete_jo', undefined, null
        );
      })
  };
}
