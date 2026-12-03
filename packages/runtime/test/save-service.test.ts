import { describe, expect, it } from 'vitest';
import {
  SaveServiceToken,
  type Logger,
  type SaveRecordV1,
  type SaveService,
} from '@rose/plugin-sdk';
import { createTestHarness, FakePresenter, MemoryStorage } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor, waitForAsync } from './helpers';

class FailingStorage extends MemoryStorage {
  override async write(): Promise<void> {
    throw new Error('disk full');
  }
}

const story = makeStory(
  'save-service',
  [{ op: 'bg', asset: 'bg' }, { op: 'say', text: 'waiting', speaker: 'narrator' }, { op: 'end' }],
  {
    characters: { narrator: { name: 'Narrator' } },
    assets: { images: { bg: 'bg.png' } },
  },
);

async function saveService(harness: ReturnType<typeof createTestHarness>): Promise<SaveService> {
  await harness.runtime.ready;
  return harness.runtime.services.get(SaveServiceToken);
}

async function storageKeyEndingWith(storage: MemoryStorage, logicalKey: string): Promise<string> {
  const keys = await storage.keys();
  const key = keys.find((candidate) => candidate.endsWith(logicalKey));
  if (!key) throw new Error(`Missing storage key ending with ${logicalKey}`);
  return key;
}

async function pendingRun(storySource = story) {
  const presenter = new DeferredPresenter();
  const harness = createTestHarness({ story: storySource, presenter });
  const running = harness.runtime.start();
  await waitFor(() => presenter.pendingSay !== null);
  return { harness, presenter, running };
}

describe('SaveService', () => {
  it('refuses to save before the story starts or after it finishes', async () => {
    const harness = createTestHarness({ story });
    const save = await saveService(harness);
    await expect(save.save('1')).rejects.toThrow('before the story starts');

    await harness.runtime.start();
    await expect(save.save('1')).rejects.toThrow('before the story starts');
  });

  it('writes slots, lists metadata, and removes slots', async () => {
    const { harness, presenter, running } = await pendingRun();
    const save = await saveService(harness);

    const events: Array<[string, unknown]> = [];
    harness.runtime.on('save:before', (payload) => events.push(['before', payload]));
    harness.runtime.on('save:after', (payload) => events.push(['after', payload]));

    await save.save('2');
    await save.save('10');
    await save.saveAuto();

    const rawKey = await storageKeyEndingWith(harness.storage, 'save:2');
    const raw = await harness.storage.read(rawKey);
    expect(raw).not.toBeNull();
    const record = JSON.parse(raw ?? '{}') as SaveRecordV1;
    expect(record.format).toBe('lp-save');
    expect(record.execution.pending).toMatchObject({ kind: 'say' });
    expect(events).toEqual([
      ['before', { slot: '2' }],
      ['after', { slot: '2' }],
      ['before', { slot: '10' }],
      ['after', { slot: '10' }],
    ]);

    const slots = await save.list();
    expect(slots.map((slot) => slot.slot)).toEqual(['auto', '2', '10']);
    expect(slots[0]).toMatchObject({ auto: true, title: 'save-service', sceneId: 'main' });
    expect(slots[1]).toMatchObject({ auto: false, title: 'save-service' });
    expect(typeof slots[0]?.savedAt).toBe('number');

    await save.remove('2');
    expect((await save.list()).map((slot) => slot.slot)).toEqual(['auto', '10']);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('ignores corrupted or incomplete records in list and load', async () => {
    const { harness, presenter, running } = await pendingRun();
    const save = await saveService(harness);
    await save.save('1');
    const savedKey = await storageKeyEndingWith(harness.storage, 'save:1');
    const prefix = savedKey.slice(0, -'save:1'.length);
    await harness.storage.write(`${prefix}save:bad-json`, '{');
    await harness.storage.write(`${prefix}save:bad-shape`, JSON.stringify({ format: 'lp-save' }));

    const slots = await save.list();
    expect(slots.map((slot) => slot.slot)).toEqual(['1']);

    await expect(save.load('missing')).rejects.toThrow('not found');
    await expect(save.load('bad-json')).rejects.toThrow('corrupted');

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('serializes concurrent writes to different slots', async () => {
    const { harness, presenter, running } = await pendingRun();
    const save = await saveService(harness);

    await Promise.all([save.save('1'), save.save('2')]);
    expect((await save.list()).map((slot) => slot.slot)).toEqual(['1', '2']);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('sorts non-numeric slots alphabetically', async () => {
    const { harness, presenter, running } = await pendingRun();
    const save = await saveService(harness);
    await save.save('beta');
    await save.save('alpha');
    expect((await save.list()).map((slot) => slot.slot)).toEqual(['alpha', 'beta']);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('logs and rejects when a slot write fails', async () => {
    const errors: unknown[][] = [];
    const logger: Logger = {
      debug() {},
      info() {},
      warn() {},
      error(...args: unknown[]) {
        errors.push(args);
      },
    };
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story,
      presenter,
      storage: new FailingStorage(),
      logger,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);
    const save = await saveService(harness);

    await expect(save.save('1')).rejects.toThrow('disk full');
    expect(errors.some((entry) => String(entry[0]).includes('Save write failed'))).toBe(true);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('loads a slot back into the runtime', async () => {
    const storage = new MemoryStorage();
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story, presenter, storage });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);
    await (await saveService(harness)).save('1');
    presenter.pendingSay?.resolve('advance');
    await running;

    const target = createTestHarness({ story, storage });
    await (await saveService(target)).load('1');
    await waitFor(() => target.runtime.status === 'finished');
    expect((target.presenter as FakePresenter).says.map((line) => line.text)).toEqual(['waiting']);
    expect((target.presenter as FakePresenter).sayInstants).toEqual([true]);
    expect(target.stage.snapshot.background).toEqual({ assetId: 'bg' });
  });

  it('auto-saves on the schedule and flushes when the page is hidden', async () => {
    const first = await pendingRun();
    const firstSave = await saveService(first.harness);
    first.harness.clock.advance(8100);
    await waitForAsync(async () => (await firstSave.list()).some((slot) => slot.auto));
    first.presenter.pendingSay?.resolve('advance');
    await first.running;

    const second = await pendingRun();
    const secondSave = await saveService(second.harness);
    second.harness.env.setHidden(true);
    await waitForAsync(async () => (await secondSave.list()).some((slot) => slot.auto));
    expect(second.harness.env.hidden).toBe(true);
    second.presenter.pendingSay?.resolve('advance');
    await second.running;
  });

  it('does not auto-save after the story ends', async () => {
    const harness = createTestHarness({ story });
    const save = await saveService(harness);
    await harness.runtime.start();
    await save.saveAuto();
    expect((await save.list()).some((slot) => slot.auto)).toBe(false);
  });
});
