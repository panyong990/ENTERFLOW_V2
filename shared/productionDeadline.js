// Shared original MAIN transit estimates and weekday calculation.

export const WAREHOUSE_PICKUP_DESTINATION = "Pick up from Enter-Fil warehouse";

export const DELIVERY_TRANSIT_TIME_ESTIMATES = {
  "Company Vehicle": { minCalendarDays: 1, maxCalendarDays: 2, isPlaceholder: true },
  Lalamove: { minCalendarDays: 0, maxCalendarDays: 1, isPlaceholder: true },
  "AP Cargo": { minCalendarDays: 3, maxCalendarDays: 5, isPlaceholder: true },
  "Fast Cargo": { minCalendarDays: 3, maxCalendarDays: 5, isPlaceholder: true },
  "Client Pick-up": { minCalendarDays: 0, maxCalendarDays: 0, isPlaceholder: false },
};

export const DELIVERY_TRANSIT_ESTIMATE_NOTICE =
  "Temporary placeholder estimates only; Enter-Fil has not confirmed these transit times.";

export function getDeliveryTransitEstimate(deliveryMethod) {
  if (!deliveryMethod) return undefined;
  return Object.entries(DELIVERY_TRANSIT_TIME_ESTIMATES)
    .find(([method]) => method === deliveryMethod)?.[1];
}

export function formatTransitTimeEstimate(estimate, deliveryMethod) {
  if (!estimate) return undefined;
  if (deliveryMethod === "Client Pick-up") return "No transit period (client pick-up)";
  if (estimate.minCalendarDays === estimate.maxCalendarDays) {
    return `${estimate.maxCalendarDays} calendar ${estimate.maxCalendarDays === 1 ? "day" : "days"}`;
  }
  return `${estimate.minCalendarDays}–${estimate.maxCalendarDays} calendar days`;
}

export function formatDeliveryTransitEstimate(deliveryMethod) {
  return formatTransitTimeEstimate(getDeliveryTransitEstimate(deliveryMethod), deliveryMethod);
}

export function parseQuotationTimeframeCalendarDays(timeframe) {
  const normalized = timeframe.trim().replace(/[–—]/g, "-");
  const range = normalized.match(
    /^(\d+)\s*(?:-|to)\s*(\d+)\s*(?:(?:calendar|working)\s*)?(days?|weeks?)\b/i,
  );
  const single = normalized.match(/^(\d+)\s*(?:(?:calendar|working)\s*)?(days?|weeks?)\b/i);
  const amount = range ? Number(range[2]) : single ? Number(single[1]) : Number.NaN;
  const unit = (range?.[3] ?? single?.[2])?.toLowerCase();

  if (!Number.isSafeInteger(amount) || amount <= 0 || !unit) return undefined;
  if (range && Number(range[1]) > amount) return undefined;

  const calendarDays = unit.startsWith("week") ? amount * 7 : amount;
  return Number.isSafeInteger(calendarDays) ? calendarDays : undefined;
}

function isValidDate(date) {
  return !Number.isNaN(date.getTime());
}

function formatUTCDate(date) {
  return date.toISOString().slice(0, 10);
}

export function calculateProductionDeadline(
  quotationTimeframe,
  deliveryMethod,
  generatedAt = new Date(),
) {
  if (!quotationTimeframe || !deliveryMethod || !isValidDate(generatedAt)) return undefined;

  const quotationCalendarDays = parseQuotationTimeframeCalendarDays(quotationTimeframe);
  const transitEstimate = getDeliveryTransitEstimate(deliveryMethod);
  if (
    quotationCalendarDays === undefined
    || !transitEstimate
    || !Number.isSafeInteger(transitEstimate.minCalendarDays)
    || !Number.isSafeInteger(transitEstimate.maxCalendarDays)
    || transitEstimate.minCalendarDays < 0
    || transitEstimate.maxCalendarDays < transitEstimate.minCalendarDays
  ) {
    return undefined;
  }

  const productionCalendarDays = quotationCalendarDays - transitEstimate.maxCalendarDays;
  if (productionCalendarDays <= 0) return undefined;

  const deadline = new Date(Date.UTC(
    generatedAt.getFullYear(),
    generatedAt.getMonth(),
    generatedAt.getDate(),
  ));
  deadline.setUTCDate(deadline.getUTCDate() + 1);
  while (deadline.getUTCDay() === 0 || deadline.getUTCDay() === 6) {
    deadline.setUTCDate(deadline.getUTCDate() + 1);
  }

  // Count the first business day above, then add complete working weeks and
  // the remaining weekdays in constant time, including very large inputs.
  const remainingDays = productionCalendarDays - 1;
  const wholeWeeks = Math.floor(remainingDays / 5);
  const extraWeekdays = remainingDays % 5;
  const weekendDays = deadline.getUTCDay() + extraWeekdays > 5 ? 2 : 0;
  deadline.setUTCDate(deadline.getUTCDate() + wholeWeeks * 7 + extraWeekdays + weekendDays);
  if (!isValidDate(deadline) || deadline.getUTCFullYear() > 9999 || deadline.getUTCFullYear() < 1000) return undefined;

  return {
    quotationCalendarDays,
    maximumTransitCalendarDays: transitEstimate.maxCalendarDays,
    productionCalendarDays,
    productionDueDate: formatUTCDate(deadline),
  };
}
