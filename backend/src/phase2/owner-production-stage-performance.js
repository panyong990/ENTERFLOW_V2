import {calculateStageDuration} from
  './owner-production-stage-duration.js';

import {validateProductionStageCatalog} from
  './production-stage-policy.js';

function group(rows,key) {
  const result=new Map();

  for(const row of rows) {
    const value=row[key];

    if(!result.has(value)) result.set(value,[]);
    result.get(value).push(row);
  }

  return result;
}

function safeAdd(a,b) {
  const total=a+b;

  if(!Number.isSafeInteger(total))
    throw new Error('DURATION_TOTAL_OVERFLOW');

  return total;
}

function reportingMonth(value) {
  if(!(value instanceof Date) &&
     (typeof value!=='string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)))
    return null;

  const date=new Date(value);
  if(!Number.isFinite(date.getTime())) return null;

  if(typeof value==='string') {
    const normalized=value.replace(
      /(?:\.(\d{1,3}))?Z$/,
      (_,fraction)=>'.'+(fraction||'').padEnd(3,'0')+'Z'
    );

    if(date.toISOString()!==normalized) return null;
  }

  return new Date(
    date.getTime()+28800000
  ).toISOString().slice(0,7);
}

export function buildStagePerformance({
  month,catalog,stages,events,shortages
}) {
  if(typeof month!=='string' ||
     !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))
    throw new Error('INVALID_REPORTING_MONTH');

  if(![catalog,stages,events,shortages].every(Array.isArray))
    throw new Error('INCOMPLETE_SOURCE_RECORDS');

  const ordered=[...catalog].sort(
    (a,b)=>Number(a.stage_order)-Number(b.stage_order)
  );

  validateProductionStageCatalog(ordered);

  const buckets=ordered.map(stage=>({
    stageTypeId:stage.stage_id,
    stageOrder:Number(stage.stage_order),
    stageName:stage.stage_name,
    completedStages:0,
    measuredStages:0,
    unavailableStages:0,
    totalElapsedMs:0,
    totalHoldMs:0,
    totalNetMs:0,
    averageNetMs:null,
    records:[]
  }));

  const byStageType=new Map(
    buckets.map(bucket=>[bucket.stageTypeId,bucket])
  );

  const stageEvents=group(events,'stageId');
  const jobShortages=group(shortages,'jobOrderId');

  const seen=new Set();
  const covered=new Set();

  let unassignedCompletionDates=0;

  for(const stage of stages) {
    if(typeof stage.id!=='string' ||
       typeof stage.jobOrderId!=='string' ||
       !/^[1-9]\d{0,19}$/.test(stage.id) ||
       !/^[1-9]\d{0,19}$/.test(stage.jobOrderId) ||
       seen.has(stage.id)) {
      throw new Error('INVALID_STAGE_IDENTITY');
    }

    seen.add(stage.id);

    if(stage.status!=='completed' ||
       stage.jobStatus==='cancelled' ||
       stage.archivedAt!=null) continue;

    const completedMonth=reportingMonth(stage.completedAt);

    if(completedMonth===null) {
      unassignedCompletionDates++;
      continue;
    }

    if(completedMonth!==month) continue;

    const bucket=byStageType.get(stage.stageTypeId);

    if(!bucket)
      throw new Error('UNKNOWN_STAGE_TYPE');

    const duration=calculateStageDuration(
      stage,
      stageEvents.get(stage.id) || [],
      jobShortages.get(stage.jobOrderId) || []
    );

    covered.add(stage.jobOrderId);
    bucket.completedStages++;

    bucket.records.push({
      stageId:stage.id,
      jobOrderId:stage.jobOrderId,
      reference:stage.reference ?? null,
      startedAt:stage.startedAt,
      completedAt:stage.completedAt,
      ...duration
    });

    if(!duration.eligible) {
      bucket.unavailableStages++;
      continue;
    }

    bucket.measuredStages++;

    bucket.totalElapsedMs=safeAdd(
      bucket.totalElapsedMs,duration.elapsedMs
    );

    bucket.totalHoldMs=safeAdd(
      bucket.totalHoldMs,duration.holdMs
    );

    bucket.totalNetMs=safeAdd(
      bucket.totalNetMs,duration.netMs
    );
  }

  for(const bucket of buckets) {
    if(bucket.measuredStages>0) {
      bucket.averageNetMs=
        bucket.totalNetMs/bucket.measuredStages;
    } else {
      bucket.totalElapsedMs=null;
      bucket.totalHoldMs=null;
      bucket.totalNetMs=null;
    }
  }

  const measured=buckets.filter(
    bucket=>bucket.measuredStages>0
  );

  const sum=(rows,key)=>rows.reduce(
    (total,row)=>safeAdd(total,row[key]),0
  );

  let longest=[];

  for(const bucket of measured) {
    if(!longest.length) {
      longest=[bucket];
      continue;
    }

    const best=longest[0];

    // Compare exact ratios without premature rounding.
    const left=BigInt(bucket.totalNetMs)*
      BigInt(best.measuredStages);

    const right=BigInt(best.totalNetMs)*
      BigInt(bucket.measuredStages);

    if(left>right) longest=[bucket];
    else if(left===right) longest.push(bucket);
  }

  return {
    month,
    timezone:'Asia/Manila',
    jobOrdersCovered:covered.size,
    completedStages:sum(buckets,'completedStages'),
    measuredStages:sum(buckets,'measuredStages'),
    unavailableStages:sum(buckets,'unavailableStages'),
    unassignedCompletionDates,
    totalHoldMs:measured.length
      ? sum(measured,'totalHoldMs') : null,
    longestAverageStages:longest.map(bucket=>({
      stageTypeId:bucket.stageTypeId,
      stageName:bucket.stageName,
      averageNetMs:bucket.averageNetMs
    })),
    stages:buckets
  };
}
