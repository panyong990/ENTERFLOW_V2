const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const manilaDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila" });
const manilaDateKey = new Intl.DateTimeFormat("en", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Manila"
});

export function manilaToday(now = new Date()) {
  const numeric = manilaDateKey.formatToParts(now);
  const part = name => numeric.find(value => value.type === name).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const dateKey = value => value.toISOString().slice(0, 10);
const monthDate = month => new Date(`${month}-01T00:00:00Z`);

export function shiftProductionMonth(month, delta) {
  const date = monthDate(month);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return dateKey(date).slice(0, 7);
}

export function productionMonth(month) {
  const first = monthDate(month);
  const year = first.getUTCFullYear();
  const index = first.getUTCMonth();
  const last = new Date(Date.UTC(year, index + 1, 0));
  const leading = (first.getUTCDay() + 6) % 7;
  const length = Math.ceil((leading + last.getUTCDate()) / 7) * 7;
  const days = Array.from({ length }, (_, indexInGrid) => {
    const date = new Date(Date.UTC(year, index, indexInGrid + 1 - leading));
    return { key: dateKey(date), number: date.getUTCDate(), inMonth: date.getUTCMonth() === index };
  });
  return { days, label: monthLabel.format(first), dueFrom: dateKey(first), dueTo: dateKey(last) };
}

export function productionDateLabel(value, timestamp = false) {
  if (!value) return "Not recorded";
  const date = new Date(timestamp ? value : `${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? "Unavailable" : (timestamp ? manilaDate : dateLabel).format(date);
}

export const activeProductionJob = job => ["prepared", "in_production"].includes(job.status);
export const rushProductionJob = job => [true, 1, "1"].includes(job.rush);

export function productionProductLabel(job) {
  if (job.firstItemName && job.itemCount > 1) return `${job.firstItemName} +${job.itemCount - 1} more`;
  return job.firstItemName || job.productSummary || "Product not recorded";
}

export function productionStatus(job, today) {
  if (job.status === "cancelled") return "cancelled";
  if (["ready_for_dispatch", "delivered"].includes(job.status) && job.completedAt) return "completed";
  if (!activeProductionJob(job)) return "unknown";
  if (job.productionDueDate && job.productionDueDate < today) return "overdue";
  if (job.paused === true || job.manualHold === true) return "hold";
  return job.status === "in_production" ? "progress" : "prepared";
}

/** @template T @param {T[]} jobs @returns {Map<string, T[]>} */
export function groupProductionDeadlines(jobs, status, today) {
  const dates = new Map();
  for (const job of jobs) {
    if (!job.productionDueDate || job.status === "cancelled" ||
        (status !== "all" && productionStatus(job, today) !== status)) continue;
    if (!dates.has(job.productionDueDate)) dates.set(job.productionDueDate, []);
    dates.get(job.productionDueDate).push(job);
  }
  return dates;
}

/** @template T @param {T[]} jobs */
export function previewDayJobs(jobs) {
  return { visible: jobs.slice(0, 2), overflow: Math.max(0, jobs.length - 2) };
}

export function monthlyProductionCounts(jobs, today, { dueFrom, dueTo }) {
  const counts = { scheduled: 0, active: 0, completed: 0, overdue: 0 };
  for (const job of jobs) {
    const due = job.productionDueDate;
    if (!due || due < dueFrom || due > dueTo || job.status === "cancelled") continue;
    counts.scheduled++;
    if (activeProductionJob(job)) counts.active++;
    const status = productionStatus(job, today);
    if (status === "completed") counts.completed++;
    if (status === "overdue") counts.overdue++;
  }
  return counts;
}

async function fetchPages(list, filters, signal) {
  const records = new Map();
  const pageSize = 100;
  let total;
  for (let page = 1; page === 1 || records.size < total; page++) {
    signal.throwIfAborted();
    const result = await list({ ...filters, page, pageSize }, signal);
    signal.throwIfAborted();
    if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total) || result.total < 0 ||
        Number(result.page) !== page || (total !== undefined && result.total !== total)) {
      throw new Error("Incomplete production records.");
    }
    total = result.total;
    if (result.items.length !== Math.min(pageSize, total - (page - 1) * pageSize)) {
      throw new Error("Incomplete production records.");
    }
    for (const job of result.items) {
      if (typeof job?.id !== "string" || !job.id || records.has(job.id)) throw new Error("Invalid Job Order identity.");
      records.set(job.id, job);
    }
  }
  return [...records.values()];
}

export async function readProductionCalendarRecords(list, scope, signal) {
  if (scope.mode === "calendar") {
    const { dueFrom, dueTo } = productionMonth(scope.month);
    return fetchPages(list, {
      status: "all", dueFrom, dueTo, ...(scope.search ? { q: scope.search } : {})
    }, signal);
  }
  const prepared = await fetchPages(list, { status: "prepared" }, signal);
  const running = await fetchPages(list, { status: "in_production" }, signal);
  return [...new Map([...prepared, ...running].filter(activeProductionJob).map(job => [job.id, job])).values()];
}
