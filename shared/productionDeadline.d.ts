export interface TransitTimeEstimate {
  minCalendarDays: number;
  maxCalendarDays: number;
  isPlaceholder: boolean;
}
export interface ProductionDeadlineCalculation {
  quotationCalendarDays: number;
  maximumTransitCalendarDays: number;
  productionCalendarDays: number;
  productionDueDate: string;
}
export const WAREHOUSE_PICKUP_DESTINATION: string;
export const DELIVERY_TRANSIT_TIME_ESTIMATES: Record<string, TransitTimeEstimate>;
export const DELIVERY_TRANSIT_ESTIMATE_NOTICE: string;
export function getDeliveryTransitEstimate(deliveryMethod?: string): TransitTimeEstimate | undefined;
export function formatTransitTimeEstimate(estimate?: TransitTimeEstimate, deliveryMethod?: string): string | undefined;
export function formatDeliveryTransitEstimate(deliveryMethod?: string): string | undefined;
export function parseQuotationTimeframeCalendarDays(timeframe: string): number | undefined;
export function calculateProductionDeadline(quotationTimeframe: string | undefined, deliveryMethod: string | undefined, generatedAt?: Date): ProductionDeadlineCalculation | undefined;
