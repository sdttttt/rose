import type { GameSettings, HistoryEntry, SaveSlotInfo } from './state';

export interface ServiceToken<T> {
  readonly key: symbol;
  readonly name: string;
  readonly __type?: T;
}

export function createServiceToken<T>(name: string): ServiceToken<T> {
  return { key: Symbol.for(`lp.service.${name}`), name };
}

export interface ServiceRegistry {
  provide<T>(token: ServiceToken<T>, value: T): () => void;
  get<T>(token: ServiceToken<T>): T;
  tryGet<T>(token: ServiceToken<T>): T | undefined;
}

export interface SaveService {
  list(): Promise<SaveSlotInfo[]>;
  save(slot: string): Promise<void>;
  load(slot: string): Promise<void>;
  remove(slot: string): Promise<void>;
  saveAuto(): Promise<void>;
}

export interface SettingsService {
  get(): GameSettings;
  update(patch: Partial<GameSettings>): void;
  subscribe(callback: (settings: GameSettings) => void): () => void;
}

export interface HistoryService {
  list(): readonly HistoryEntry[];
  clear(): void;
  subscribe(callback: (entries: readonly HistoryEntry[]) => void): () => void;
}

export const SaveServiceToken = createServiceToken<SaveService>('save');
export const SettingsServiceToken = createServiceToken<SettingsService>('settings');
export const HistoryServiceToken = createServiceToken<HistoryService>('history');
