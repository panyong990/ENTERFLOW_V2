interface Material {
  id: string; name: string; unit: string;
  qtyInStock?: string | number | null; quantityStatus?: string;
  threshold?: string | number | null; thresholdStatus?: string;
  categoryId?: string | null; category?: string | null;
}
interface Counts { healthy: number; low: number; out: number; unknown: number }
interface ClassifiedMaterial extends Material {
  quantity: number | null; verifiedThreshold: number | null; status: keyof Counts;
}
export function verifiedNumber(value: unknown, status: unknown): number | null;
export function formatVerifiedQuantity(value: unknown, status: unknown): string | null;
export function classifyMaterial(material: Material): ClassifiedMaterial;
export function buildInventoryOverview(payload: { materials: Material[] }): {
  total: number; counts: Counts;
  materials: (ClassifiedMaterial & { categoryKey: string; categoryLabel: string })[];
  categories: (Counts & { key: string; label: string; total: number })[];
};
