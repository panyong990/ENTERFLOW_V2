import type { SalesOrderRow, SalesOrderDetail } from '../useSalesOrders';
export function createPipelineDetailReader(options: {
  load(id: string, signal: AbortSignal): Promise<SalesOrderDetail>;
  apply(id: string, detail: SalesOrderDetail): void;
  onError?: (id: string, cause: unknown) => void;
  now?: () => number;
  concurrency?: number;
  automatic?: boolean;
}): {
  updateRows(rows: SalesOrderRow[], options?: {forceWatched?:boolean}): Promise<boolean[]>;
  refreshOrder(id: string): Promise<boolean>;
  watchOrder(id: string): () => void;
  dispose(): void;
  cache: Map<string, { signature: string; fetchedAt: number; detail: SalesOrderDetail }>;
};
