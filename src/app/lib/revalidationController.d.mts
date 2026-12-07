export interface RevalidationProtection {
  isProtected(): boolean;
  capture(): number;
  canApply(revision: number): boolean;
  subscribe(listener: () => void): () => void;
}
export interface RefreshContext {
  canApply(): boolean;
  commit(apply: () => void): boolean;
}
export interface RevalidationController {
  request(options?: { force?: boolean }): Promise<boolean>;
  resume(): Promise<boolean>;
  defer(): void;
  dispose(): void;
  readonly running: boolean;
  readonly pending: boolean;
  readonly disposed: boolean;
}
export function createRevalidationController(options: {
  refresh(signal: AbortSignal, context: RefreshContext): unknown | Promise<unknown>;
  isVisible?: () => boolean;
  isProtected?: () => boolean;
  protection?: RevalidationProtection | null;
  minIntervalMs?: number;
  now?: () => number;
  onError?: (cause: unknown) => void;
}): RevalidationController;
