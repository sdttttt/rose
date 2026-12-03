/**
 * Save slot management.
 *
 * Writes are serialized through a promise chain so two saves cannot interleave.
 * Auto-saves are debounced and rate-limited to avoid hammering storage.
 */

import type {
  Clock,
  EnvPort,
  HookRegistry,
  Logger,
  RuntimeFacade,
  SaveRecordV1,
  SaveService,
  SaveSlotInfo,
  StorageAdapter,
} from '@rose/plugin-sdk';

const AUTO_SLOT = 'auto';
const AUTO_KEY = `save:${AUTO_SLOT}`;

function slotKey(slot: string): string {
  return `save:${slot}`;
}

function parseRecord(raw: string): SaveRecordV1 | null {
  try {
    const value = JSON.parse(raw) as SaveRecordV1;
    if (value?.format !== 'lp-save' || typeof value.savedAt !== 'number') return null;
    return value;
  } catch {
    return null;
  }
}

export class SaveServiceImpl implements SaveService {
  // All writes go through this chain to keep storage operations ordered.
  private writeChain: Promise<unknown> = Promise.resolve();
  private autoTimer: number | null = null;
  private lastAutoAt = 0;
  private dirty = false;

  constructor(
    private readonly runtime: RuntimeFacade,
    private readonly storage: StorageAdapter,
    private readonly clock: Clock,
    private readonly env: EnvPort,
    private readonly hooks: HookRegistry,
    private readonly log: Logger,
  ) {}

  /** Lists readable slots, sorted with the auto slot first. */
  async list(): Promise<SaveSlotInfo[]> {
    const keys = await this.storage.keys('save:');
    const result: SaveSlotInfo[] = [];
    for (const key of keys) {
      const slot = key.slice('save:'.length);
      if (!slot) continue;
      const raw = await this.storage.read(key);
      if (!raw) continue;
      const record = parseRecord(raw);
      if (!record) continue;
      result.push({
        slot,
        title: record.story.title,
        savedAt: record.savedAt,
        sceneId: record.execution.sceneId,
        auto: slot === AUTO_SLOT,
      });
    }
    result.sort((left, right) => {
      if (left.auto !== right.auto) return left.auto ? -1 : 1;
      const leftNumber = Number(left.slot);
      const rightNumber = Number(right.slot);
      if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber))
        return leftNumber - rightNumber;
      return left.slot.localeCompare(right.slot);
    });
    return result;
  }

  /** Saves the current snapshot. Only possible while a run is active. */
  async save(slot: string): Promise<void> {
    if (!this.canCapture()) {
      throw new Error('Cannot save before the story starts.');
    }
    this.hooks.emit('save:before', { slot });
    const record = this.runtime.capture();
    await this.enqueueWrite(slotKey(slot), record);
    this.hooks.emit('save:after', { slot });
  }

  /** Reads a slot and hands it to the runtime for validation and restore. */
  async load(slot: string): Promise<void> {
    const raw = await this.storage.read(slotKey(slot));
    if (!raw) throw new Error(`Save slot not found: ${slot}`);
    const record = parseRecord(raw);
    if (!record) throw new Error(`Save slot is corrupted: ${slot}`);
    await this.runtime.restore(record);
  }

  async remove(slot: string): Promise<void> {
    await this.storage.remove(slotKey(slot));
  }

  async saveAuto(): Promise<void> {
    if (!this.canCapture()) return;
    this.dirty = false;
    const record = this.runtime.capture();
    await this.enqueueWrite(AUTO_KEY, record);
    this.lastAutoAt = this.clock.now();
  }

  /** Requests an auto-save after a short debounce and an 8 second minimum gap. */
  scheduleAuto(): void {
    if (!this.canCapture()) return;
    this.dirty = true;
    if (this.autoTimer !== null) this.clock.clearTimeout(this.autoTimer);
    const wait = Math.max(1200, this.lastAutoAt + 8000 - this.clock.now());
    this.autoTimer = this.clock.setTimeout(() => {
      this.autoTimer = null;
      void this.saveAuto().catch((error) => this.log.warn('Auto save failed', error));
    }, wait);
  }

  /** Writes immediately when the page becomes hidden, before timers are paused. */
  flushOnHide(hidden: boolean): void {
    if (!hidden || !this.dirty) return;
    if (this.autoTimer !== null) {
      this.clock.clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
    void this.saveAuto().catch((error) => this.log.warn('Auto save failed', error));
  }

  dispose(): void {
    if (this.autoTimer !== null) {
      this.clock.clearTimeout(this.autoTimer);
      this.autoTimer = null;
    }
  }

  /** Saves are only meaningful while the story is running, waiting, or paused. */
  private canCapture(): boolean {
    const status = this.runtime.status;
    return status === 'running' || status === 'waiting' || status === 'paused';
  }

  /** Chains a write so saves complete in the order they were requested. */
  private enqueueWrite(key: string, record: SaveRecordV1): Promise<void> {
    const next = this.writeChain.then(() => this.storage.write(key, JSON.stringify(record)));
    this.writeChain = next.catch((error) => {
      this.log.error('Save write failed', error);
    });
    return next;
  }
}
