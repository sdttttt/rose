import {
  DEFAULT_GAME_SETTINGS,
  type GameSettings,
  type HookRegistry,
  type SettingsService,
  type StorageAdapter,
  type Clock,
} from '@rose/plugin-sdk';

const SETTINGS_KEY = 'settings:v1';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitize(input: Partial<GameSettings>): GameSettings {
  const base = DEFAULT_GAME_SETTINGS;
  return {
    textSpeed: clamp(
      typeof input.textSpeed === 'number' && Number.isFinite(input.textSpeed)
        ? input.textSpeed
        : base.textSpeed,
      5,
      120,
    ),
    autoDelayMs: clamp(
      typeof input.autoDelayMs === 'number' && Number.isFinite(input.autoDelayMs)
        ? input.autoDelayMs
        : base.autoDelayMs,
      200,
      10000,
    ),
    masterVolume: clamp(
      typeof input.masterVolume === 'number' && Number.isFinite(input.masterVolume)
        ? input.masterVolume
        : base.masterVolume,
      0,
      1,
    ),
    bgmVolume: clamp(
      typeof input.bgmVolume === 'number' && Number.isFinite(input.bgmVolume)
        ? input.bgmVolume
        : base.bgmVolume,
      0,
      1,
    ),
    seVolume: clamp(
      typeof input.seVolume === 'number' && Number.isFinite(input.seVolume)
        ? input.seVolume
        : base.seVolume,
      0,
      1,
    ),
    voiceVolume: clamp(
      typeof input.voiceVolume === 'number' && Number.isFinite(input.voiceVolume)
        ? input.voiceVolume
        : base.voiceVolume,
      0,
      1,
    ),
    muted: typeof input.muted === 'boolean' ? input.muted : base.muted,
  };
}

export class SettingsServiceImpl implements SettingsService {
  private current: GameSettings = { ...DEFAULT_GAME_SETTINGS };
  private listeners = new Set<(settings: GameSettings) => void>();
  private saveTimer: number | null = null;

  constructor(
    private readonly storage: StorageAdapter,
    private readonly clock: Clock,
    private readonly hooks: HookRegistry,
    private readonly onError: (error: unknown) => void,
  ) {}

  async load(): Promise<void> {
    try {
      const raw = await this.storage.read(SETTINGS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      this.current = sanitize(parsed);
      this.notify();
    } catch (error) {
      this.onError(error);
    }
  }

  get(): GameSettings {
    return this.current;
  }

  update(patch: Partial<GameSettings>): void {
    this.current = sanitize({ ...this.current, ...patch });
    this.notify();
    this.scheduleSave();
  }

  subscribe(callback: (settings: GameSettings) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  dispose(): void {
    if (this.saveTimer !== null) {
      this.clock.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flush();
    this.listeners.clear();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener(this.current);
    this.hooks.emit('settings:change', this.current);
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) this.clock.clearTimeout(this.saveTimer);
    this.saveTimer = this.clock.setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 250);
  }

  private flush(): void {
    void this.storage.write(SETTINGS_KEY, JSON.stringify(this.current)).catch(this.onError);
  }
}
