function timestamp(value) {
  if(value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? value.getTime() : null;
  }

  if(typeof value !== 'string' ||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(value)) {
    return null;
  }

  const ms=Date.parse(value);
  if(!Number.isFinite(ms)) return null;

  const normalized=value.replace(
    /(?:\.(\d{1,3}))?Z$/,
    (_,fraction)=>'.'+(fraction||'').padEnd(3,'0')+'Z'
  );

  return new Date(ms).toISOString()===normalized
    ? ms : null;
}

function unavailable(reason) {
  return {
    eligible:false,
    reason,
    elapsedMs:null,
    holdMs:null,
    netMs:null
  };
}

// Clip intervals to the recorded stage boundaries.
// Merge overlaps so a paused minute is counted only once.

export function mergeHoldIntervals(intervals,start,end) {
  if(!Number.isSafeInteger(start) ||
     !Number.isSafeInteger(end) || end<start) {
    throw new Error('INVALID_STAGE_BOUNDARIES');
  }

  for(const interval of intervals) {
    if(!Array.isArray(interval) ||
       interval.length!==2 ||
       !interval.every(Number.isSafeInteger) ||
       interval[1]<interval[0]) {
      throw new Error('INVALID_HOLD_INTERVAL');
    }
  }

  const clipped=intervals.map(([a,b])=>[
    Math.max(a,start),
    Math.min(b,end)
  ]).filter(([a,b])=>b>a)
    .sort((a,b)=>a[0]-b[0] || a[1]-b[1]);

  const merged=[];

  for(const [a,b] of clipped) {
    const previous=merged.at(-1);

    if(previous && a<=previous[1]) {
      previous[1]=Math.max(previous[1],b);
    } else {
      merged.push([a,b]);
    }
  }

  return merged;
}

export function calculateStageDuration(stage,events,shortages) {
  if(stage.status!=='completed') {
    return unavailable('STAGE_NOT_COMPLETED');
  }

  const start=timestamp(stage.startedAt);
  const end=timestamp(stage.completedAt);

  if(start===null || end===null || end<start) {
    return unavailable('INVALID_STAGE_TIMESTAMPS');
  }

  if(!Array.isArray(events) || !Array.isArray(shortages)) {
    return unavailable('INCOMPLETE_SOURCE_RECORDS');
  }

  const ordered=[];
  const seen=new Set();

  for(const event of events) {
    const time=timestamp(event.occurredAt);

    if(event.stageId!==stage.id ||
       typeof event.id!=='string' ||
       !/^[1-9]\d{0,19}$/.test(event.id) ||
       seen.has(event.id) ||
       time===null ||
       !['started','completed','reverted','held','resumed']
         .includes(event.action)) {
      return unavailable('INVALID_EVENT_HISTORY');
    }

    seen.add(event.id);
    ordered.push({...event,time});
  }

  ordered.sort((a,b)=>{
    if(a.time!==b.time) return a.time-b.time;
    const left=BigInt(a.id);
    const right=BigInt(b.id);
    return left<right?-1:left>right?1:0;
  });

  const lastRevert=ordered.findLastIndex(
    event=>event.action==='reverted'
  );

  // Ignore earlier superseded attempts.
  const attempt=ordered.slice(lastRevert+1);

  const first=attempt[0];
  const last=attempt.at(-1);

  if(attempt.length<2 ||
     first.action!=='started' ||
     last.action!=='completed' ||
     first.time<start ||
     first.time>end ||
     last.time<end ||
     (lastRevert>=0 && ordered[lastRevert].time>start)) {
    return unavailable('INCONSISTENT_ATTEMPT_HISTORY');
  }

  const manual=[];
  let openHold=null;

  for(const event of attempt.slice(1,-1)) {
    if(event.time<start || event.time>end) {
      return unavailable('HOLD_OUTSIDE_STAGE');
    }

    if(event.action==='held') {
      if(openHold!==null)
        return unavailable('DUPLICATE_HOLD');

      openHold=event.time;
    } else if(event.action==='resumed') {
      if(openHold===null)
        return unavailable('UNMATCHED_RESUME');

      manual.push([openHold,event.time]);
      openHold=null;
    } else {
      return unavailable('INVALID_ATTEMPT_SEQUENCE');
    }
  }

  if(openHold!==null)
    return unavailable('UNRESOLVED_MANUAL_HOLD');

  const material=[];

  // Existing shortage policy blocks the entire Job Order,
  // not just the stage referenced by the shortage report.
  for(const shortage of shortages) {
    if(shortage.jobOrderId!==stage.jobOrderId) {
      return unavailable('FOREIGN_SHORTAGE_RECORD');
    }

    const reported=timestamp(shortage.reportedAt);

    if(reported===null) {
      return unavailable('INVALID_SHORTAGE_TIMESTAMP');
    }

    if(reported>=end) continue;

    const resolved=timestamp(shortage.resolvedAt);

    if(shortage.status!=='resolved' || resolved===null) {
      return unavailable('UNRESOLVED_SHORTAGE_HISTORY');
    }

    if(resolved<reported) {
      return unavailable('INVALID_SHORTAGE_INTERVAL');
    }

    if(resolved>start) material.push([reported,resolved]);
  }

  const sum=intervals=>intervals.reduce(
    (total,[a,b])=>total+b-a,0
  );

  const manualMerged=mergeHoldIntervals(manual,start,end);
  const materialMerged=mergeHoldIntervals(material,start,end);
  const combined=mergeHoldIntervals(
    [...manualMerged,...materialMerged],start,end
  );

  const elapsedMs=end-start;
  const holdMs=sum(combined);

  return {
    eligible:true,
    reason:null,
    elapsedMs,
    manualHoldMs:sum(manualMerged),
    shortageHoldMs:sum(materialMerged),
    holdMs,
    netMs:elapsedMs-holdMs,
    manualHoldCycles:manual.length,
    reworked:lastRevert>=0,
    completedMonth:new Date(
      end+8*60*60*1000
    ).toISOString().slice(0,7)
  };
}
