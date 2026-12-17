import { describe, expect, it } from 'vitest';
import {
  HistoryServiceToken,
  SettingsServiceToken,
  type GameSettings,
  type Logger,
} from '@rose/plugin-sdk';
import type { SourceCommand } from '../src/script';
import { createTestHarness, MemoryStorage } from '../src/testing';
import { makeStory, waitFor } from './helpers';

function recordingLogger(): { logger: Logger; errors: unknown[][] } {
  const errors: unknown[][] = [];
  return {
    errors,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error(...args: unknown[]) {
        errors.push(args);
      },
    },
  };
}

const shortStory = makeStory(
  'plugins',
  [
    { op: 'say', text: 'one', speaker: 'narrator' },
    { op: 'say', text: 'two', speaker: 'narrator' },
    { op: 'end' },
  ],
  { characters: { narrator: { name: 'Narrator' } } },
);

describe('settings plugin', () => {
  it('loads, clamps, and persists settings in its namespaced storage', async () => {
    const storage = new MemoryStorage();
    await storage.write(
      'plugin:settings:settings:v1',
      JSON.stringify({
        textSpeed: 999,
        autoDelayMs: 50,
        masterVolume: -1,
        bgmVolume: 2,
        seVolume: 0.5,
        voiceVolume: 0.25,
        muted: true,
      }),
    );
    const harness = createTestHarness({ story: shortStory, storage });
    await harness.runtime.ready;
    const settings = harness.runtime.services.get(SettingsServiceToken);
    expect(settings.get()).toEqual({
      textSpeed: 120,
      autoDelayMs: 200,
      masterVolume: 0,
      bgmVolume: 1,
      seVolume: 0.5,
      voiceVolume: 0.25,
      muted: true,
    });
  });

  it('notifies subscribers, clamps updates, and debounces persistence', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.ready;
    const settings = harness.runtime.services.get(SettingsServiceToken);
    const changes: GameSettings[] = [];
    const off = settings.subscribe((value) => changes.push(value));
    const events: unknown[] = [];
    harness.runtime.on('settings:change', (payload) => events.push(payload));

    settings.update({ textSpeed: 3 });
    expect(settings.get().textSpeed).toBe(5);
    expect(changes).toHaveLength(1);
    expect(events).toHaveLength(1);

    off();
    settings.update({ bgmVolume: 0.2 });
    expect(changes).toHaveLength(1);

    harness.clock.advance(300);
    await waitFor(() => {
      const raw = harness.storage as MemoryStorage;
      return raw.has('plugin:settings:settings:v1');
    });
    const persisted = JSON.parse(
      (await harness.storage.read('plugin:settings:settings:v1')) ?? '{}',
    ) as GameSettings;
    expect(persisted.textSpeed).toBe(5);
    expect(persisted.bgmVolume).toBe(0.2);
  });

  it('falls back to defaults when stored settings are corrupted', async () => {
    const storage = new MemoryStorage();
    await storage.write('plugin:settings:settings:v1', '{not json');
    const { logger, errors } = recordingLogger();
    const harness = createTestHarness({ story: shortStory, storage, logger });
    await harness.runtime.ready;
    expect(harness.runtime.services.get(SettingsServiceToken).get().textSpeed).toBe(36);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('flushes pending settings on destroy', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.ready;
    harness.runtime.services.get(SettingsServiceToken).update({ bgmVolume: 0.15 });
    await harness.runtime.destroy();
    const persisted = JSON.parse(
      (await harness.storage.read('plugin:settings:settings:v1')) ?? '{}',
    ) as GameSettings;
    expect(persisted.bgmVolume).toBe(0.15);
  });
});

describe('history plugin', () => {
  it('records spoken lines with speaker names', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.start();
    const history = harness.runtime.services.get(HistoryServiceToken);
    expect(history.list().map((entry) => [entry.speaker, entry.text])).toEqual([
      ['Narrator', 'one'],
      ['Narrator', 'two'],
    ]);
    expect(history.list().every((entry) => typeof entry.at === 'number')).toBe(true);
  });

  it('clears entries and notifies subscribers', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.start();
    const history = harness.runtime.services.get(HistoryServiceToken);
    const seen: number[] = [];
    const off = history.subscribe((entries) => seen.push(entries.length));
    history.clear();
    expect(history.list()).toEqual([]);
    expect(seen).toEqual([0]);
    off();
    history.clear();
    expect(seen).toEqual([0]);
  });

  it('caps history at 200 entries', async () => {
    const commands: SourceCommand[] = [];
    for (let index = 0; index < 205; index += 1) {
      commands.push({ op: 'say', text: `line ${index}` });
    }
    commands.push({ op: 'end' });
    const harness = createTestHarness({ story: makeStory('history-cap', commands) });
    await harness.runtime.start();
    const entries = harness.runtime.services.get(HistoryServiceToken).list();
    expect(entries).toHaveLength(200);
    expect(entries[0]?.text).toBe('line 5');
    expect(entries[199]?.text).toBe('line 204');
  });

  it('clears history when a new story run starts', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.start();
    await harness.runtime.start();
    const history = harness.runtime.services.get(HistoryServiceToken);
    expect(history.list()).toHaveLength(2);
  });

  it('round-trips history through save data', async () => {
    const source = createTestHarness({ story: shortStory });
    await source.runtime.start();
    const record = source.runtime.capture();
    expect(Array.isArray(record.pluginData?.history)).toBe(true);

    const target = createTestHarness({ story: shortStory });
    await target.runtime.restore(record);
    expect(
      target.runtime.services
        .get(HistoryServiceToken)
        .list()
        .map((entry) => entry.text),
    ).toEqual(['one', 'two']);
  });

  it('skips restore entirely when save data fails the schema gate', async () => {
    const source = createTestHarness({ story: shortStory });
    await source.runtime.start();
    const record = source.runtime.capture();
    const corrupt = {
      ...record,
      pluginData: {
        ...record.pluginData,
        history: [
          { text: 'valid', speaker: 'Speaker', at: 1 },
          // Entries without a text string poison the whole payload: the
          // schema gate is fail-open per plugin, so restore is skipped
          // instead of feeding a half-broken shape into the plugin.
          { bad: true },
          { text: 42 },
        ],
      },
    };
    const target = createTestHarness({ story: shortStory });
    await target.runtime.restore(corrupt);
    expect(target.runtime.services.get(HistoryServiceToken).list()).toEqual([]);
  });

  it('filters lenient entries within schema-valid history data', async () => {
    const source = createTestHarness({ story: shortStory });
    await source.runtime.start();
    const record = source.runtime.capture();
    const lenient = {
      ...record,
      pluginData: {
        ...record.pluginData,
        history: [
          { text: 'valid', speaker: 'Speaker', at: 1 },
          { text: 'no-at' },
          { text: 'extra', unknown: 'future-field' },
        ],
      },
    };
    const target = createTestHarness({ story: shortStory });
    await target.runtime.restore(lenient);
    const entries = target.runtime.services.get(HistoryServiceToken).list();
    expect(entries.map((entry) => entry.text)).toEqual(['valid', 'no-at', 'extra']);
    expect(entries[0]).toMatchObject({ speaker: 'Speaker', at: 1 });
    expect(typeof entries[1]?.at).toBe('number');
  });
});

describe('audio plugin', () => {
  it('applies settings volumes and unlocks on the first gesture', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.ready;
    expect(harness.audio.volumes).toEqual({
      master: 0.85,
      bgm: 0.55,
      se: 0.8,
      voice: 1,
    });
    expect(harness.audio.muted).toBe(false);
    expect(harness.audio.unlocked).toBe(false);

    harness.env.gesture();
    await Promise.resolve();
    expect(harness.audio.unlocked).toBe(true);
  });

  it('reacts to settings changes', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.ready;
    harness.runtime.services.get(SettingsServiceToken).update({
      masterVolume: 0.4,
      bgmVolume: 0.3,
      seVolume: 0.2,
      voiceVolume: 0.1,
      muted: true,
    });
    expect(harness.audio.volumes).toEqual({
      master: 0.4,
      bgm: 0.3,
      se: 0.2,
      voice: 0.1,
    });
    expect(harness.audio.muted).toBe(true);
  });

  it('disposes the backend on destroy', async () => {
    const harness = createTestHarness({ story: shortStory });
    await harness.runtime.ready;
    await harness.runtime.destroy();
    expect(harness.audio.stopped).toBe(true);
  });
});
