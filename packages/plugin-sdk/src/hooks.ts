export type HookHandler = (payload: unknown) => void;

export interface HookRegistry {
  on(event: string, handler: HookHandler): () => void;
  emit(event: string, payload?: unknown): void;
}
