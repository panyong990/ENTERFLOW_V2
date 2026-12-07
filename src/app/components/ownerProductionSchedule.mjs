import {
  productionMonth,
  productionStatus,
  manilaToday,
  readProductionCalendarRecords
} from "./productionCalendarModel.mjs";

export function scheduleMonths(month, mode) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error("Invalid schedule month");
  }

  if (mode === "month") return [month];

  if (mode !== "year") {
    throw new Error("Invalid schedule mode");
  }

  return Array.from({length:12}, (_,i) =>
    month.slice(0,4) + "-" +
    String(i+1).padStart(2,"0")
  );
}

/** @returns {import('./RealOwnerProduction').Schedule['buckets'][number]} */
function makeBucket(key, label, dates) {
  return {
    key,
    label,
    start: dates[0].key,
    end: dates.at(-1).key,
    completed: 0,
    inProgress: 0,
    pending: 0,
    overdue: 0,
    onHold: 0,
    total: 0,
    jobs: []
  };
}

/** @param {import('./useProductionCalendarRecords').CalendarJob[]} jobs */
export function buildOwnerProductionSchedule(
  jobs, month, mode, today = manilaToday()
) {
  const months = scheduleMonths(month,mode);
  const buckets = [];
  const dateBuckets = new Map();
  const exceptions = [];
  const seen = new Set();

  for (const selected of months) {
    const calendar = productionMonth(selected);

    if (mode === "year") {
      const dates = calendar.days.filter(d => d.inMonth);
      const bucket = makeBucket(
        selected, calendar.label, dates
      );

      buckets.push(bucket);

      for (const day of dates) {
        dateBuckets.set(day.key,bucket);
      }

      continue;
    }

    let week = 0;

    for (let i=0;i<calendar.days.length;i+=7) {
      // Calendar grid starts on Monday.
      const dates = calendar.days
        .slice(i,i+5)
        .filter(day => day.inMonth);

      if (!dates.length) continue;

      week++;

      const bucket = makeBucket(
        selected + "-W" + week,
        "Week " + week,
        dates
      );

      buckets.push(bucket);

      for (const day of dates) {
        dateBuckets.set(day.key,bucket);
      }
    }
  }

  let scheduled = 0;

  for (const job of jobs) {
    if (
      typeof job?.id !== "string" ||
      !job.id ||
      seen.has(job.id)
    ) {
      throw new Error("Invalid or duplicate JO identity");
    }

    seen.add(job.id);

    const due = job.productionDueDate;
    const date = new Date(due + "T00:00:00Z");

    if (
      typeof due !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0,10) !== due ||
      !months.includes(due.slice(0,7))
    ) {
      throw new Error("Production Calendar scope mismatch");
    }

    if (job.status === "cancelled") continue;

    scheduled++;

    // Never silently discard or reschedule weekend JOs.
    if ([0,6].includes(date.getUTCDay())) {
      exceptions.push({
        job,
        reason:"weekend_deadline"
      });
      continue;
    }

    // Reuse the Production Calendar's status rules.
    const status = productionStatus(job,today);

    const category =
      status === "completed" ? "completed" :
      status === "overdue" ? "overdue" :
      status === "prepared" ? "pending" :
      status === "progress" ? "inProgress" :
      status === "hold" && job.status === "prepared"
        ? "pending" :
      status === "hold" && job.status === "in_production"
        ? "inProgress" :
      null;

    if (!category) {
      exceptions.push({
        job,
        reason:"unverified_status"
      });
      continue;
    }

    const bucket = dateBuckets.get(due);

    if (!bucket) {
      throw new Error("Missing production schedule bucket");
    }

    bucket[category]++;
    bucket.total++;

    if ((job.paused === true || job.manualHold === true) && category !== "completed") {
      bucket.onHold++;
    }

    bucket.jobs.push({job,category});
  }

  const chartTotal = buckets.reduce(
    (sum,bucket) => sum + bucket.total,0
  );

  if (chartTotal + exceptions.length !== scheduled) {
    throw new Error("Schedule reconciliation failed");
  }

  return {
    month,
    mode,
    today,
    scheduled,
    chartTotal,
    buckets,
    exceptions
  };
}

export async function loadOwnerProductionSchedule(
  list, month, mode, signal
) {
  const jobs = [];

  // Use exactly the same record loader as Production Calendar.
  for (const selected of scheduleMonths(month,mode)) {
    signal.throwIfAborted();

    const records = await readProductionCalendarRecords(
      list,
      {mode:"calendar",month:selected},
      signal
    );

    for (const job of records) {
      if (!job.productionDueDate?.startsWith(selected + "-")) {
        throw new Error("Calendar returned an incorrect month");
      }

      jobs.push(job);
    }
  }

  signal.throwIfAborted();

  return buildOwnerProductionSchedule(
    jobs,month,mode,manilaToday()
  );
}
