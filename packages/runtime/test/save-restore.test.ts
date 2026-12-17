import { describe, expect, it } from 'vitest';
import { HistoryServiceToken, type Logger, type SaveRecordV1 } from '@rose/plugin-sdk';
import type { StorySource } from '../src/script';
import { createTestHarness, FakePresenter } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

const pendingStory: StorySource = makeStory(
  'save-pending',
  [
    { op: 'bg', asset: 'bg' },
    { op: 'show', slot: 'hero', asset: 'hero', at: 'right' },
    { op: 'audio.bgm', asset: 'theme' },
    { op: 'say', text: 'waiting', speaker: 'narrator' },
    { op: 'end' },
  ],
  {
    characters: { narrator: { name: 'Narrator' } },
    assets: {
      images: { bg: 'bg.png', hero: 'hero.png' },
      audio: { theme: 'theme.mp3' },
    },
  },
);

const choiceStory: StorySource = makeStory('save-choice', [
  {
    op: 'choice',
    prompt: 'pick',
    options: [
      {
        id: 'a',
        text: 'A',
        body: [{ op: 'set', variable: 'chosen', value: { kind: 'lit', value: 'a' } }],
      },
      {
        id: 'b',
        text: 'B',
        body: [{ op: 'set', variable: 'chosen', value: { kind: 'lit', value: 'b' } }],
      },
    ],
  },
  { op: 'end' },
]);

async function capturePendingSay(story: StorySource): Promise<{
  record: SaveRecordV1;
  presenter: DeferredPresenter;
  running: Promise<void>;
  harness: ReturnType<typeof createTestHarness>;
}> {
  const presenter = new DeferredPresenter();
  const harness = createTestHarness({ story, presenter });
  const running = harness.runtime.start();
  await waitFor(() => presenter.pendingSay !== null);
  const record = harness.runtime.capture();
  return { record, presenter, running, harness };
}

describe('save snapshots', () => {
  it('captures execution, stage, audio, and plugin data while a say is pending', async () => {
    const { record, presenter, running } = await capturePendingSay(pendingStory);

    expect(record.format).toBe('lp-save');
    expect(record.schemaVersion).toBe(1);
    expect(record.story.id).toBe('save-pending');
    expect(record.execution.sceneId).toBe('main');
    expect(record.execution.pc).toBe(4);
    expect(record.execution.pending).toMatchObject({
      kind: 'say',
      line: { text: 'waiting', speakerName: 'Narrator' },
    });
    expect(record.stage.background).toEqual({ assetId: 'bg' });
    expect(record.stage.characters.hero).toMatchObject({ assetId: 'hero', at: 'right' });
    expect(record.audio.bgm).toEqual({ assetId: 'theme', positionMs: 0, loop: true });
    expect(Array.isArray(record.pluginData?.history)).toBe(true);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('captures a pending choice with resolved targets', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story: choiceStory, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingChoice !== null);

    const record = harness.runtime.capture();
    expect(record.execution.pending).toMatchObject({
      kind: 'choice',
      prompt: 'pick',
      options: [
        { id: 'a', text: 'A', target: { scene: 'main', pc: 1 } },
        { id: 'b', text: 'B', target: { scene: 'main', pc: 3 } },
      ],
    });

    presenter.pendingChoice?.resolve('b');
    await running;
  });
});

describe('restore', () => {
  it('restores a pending say with instant display, stage, audio, and history', async () => {
    const { record, presenter, running, harness } = await capturePendingSay(pendingStory);
    presenter.pendingSay?.resolve('advance');
    await running;

    const target = createTestHarness({ story: pendingStory });
    const fake = target.presenter as FakePresenter;
    await target.runtime.restore(record);
    await waitFor(() => target.runtime.status === 'finished');

    expect(fake.says.map((line) => line.text)).toEqual(['waiting']);
    expect(fake.sayInstants).toEqual([true]);
    expect(target.stage.snapshot.background).toEqual({ assetId: 'bg' });
    expect(target.stage.snapshot.characters.hero).toMatchObject({ assetId: 'hero', at: 'right' });
    expect(target.audio.bgm).toEqual({ assetId: 'theme', positionMs: 0, loop: true });
    expect(
      target.runtime.services
        .get(HistoryServiceToken)
        .list()
        .map((entry) => entry.text),
    ).toEqual(['waiting']);
    expect(harness.runtime.status).toBe('finished');
  });

  it('restores a finished save without starting the run loop', async () => {
    const story = makeStory('finished', [
      { op: 'set', variable: 'count', value: { kind: 'lit', value: 7 } },
      { op: 'say', text: 'done' },
      { op: 'end' },
    ]);
    const source = createTestHarness({ story });
    await source.runtime.start();
    const record = source.runtime.capture();
    expect(record.execution.finished).toBe(true);

    const target = createTestHarness({ story });
    const fake = target.presenter as FakePresenter;
    await target.runtime.restore(record);
    expect(target.runtime.status).toBe('finished');
    expect(fake.says).toEqual([]);
    expect(target.runtime.capture().execution.vars.count).toBe(7);
  });

  it('restores a pending choice and applies the selected option', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story: choiceStory, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingChoice !== null);
    const record = harness.runtime.capture();
    presenter.pendingChoice?.resolve('a');
    await running;

    const target = createTestHarness({ story: choiceStory });
    (target.presenter as FakePresenter).choiceAnswers.push('b');
    await target.runtime.restore(record);
    await waitFor(() => target.runtime.status === 'finished');

    expect(target.runtime.capture().execution.vars.chosen).toBe('b');
    expect(target.runtime.capture().execution.usedChoices).toEqual(['b']);
    expect((target.presenter as FakePresenter).choices).toHaveLength(1);
  });

  it('rejects invalid save records', async () => {
    const harness = createTestHarness({ story: choiceStory });
    (harness.presenter as FakePresenter).choiceAnswers.push('a');
    await harness.runtime.start();
    const valid = harness.runtime.capture();

    const cases: Array<[string, SaveRecordV1, string]> = [
      ['format', { ...valid, format: 'bad' } as unknown as SaveRecordV1, 'E_SAVE_FORMAT'],
      ['schema', { ...valid, schemaVersion: 2 } as unknown as SaveRecordV1, 'E_SAVE_FORMAT'],
      [
        'story',
        {
          ...valid,
          story: { ...valid.story, id: 'other-story' },
        },
        'E_SAVE_STORY',
      ],
      [
        'scene',
        {
          ...valid,
          execution: { ...valid.execution, sceneId: 'missing' },
        },
        'E_SAVE_SCENE',
      ],
      ['pc-negative', { ...valid, execution: { ...valid.execution, pc: -1 } }, 'E_SAVE_PC'],
      [
        'pc-large',
        {
          ...valid,
          execution: {
            ...valid.execution,
            pc: (valid.execution.pc ?? 0) + 100,
          },
        },
        'E_SAVE_PC',
      ],
      [
        'call-stack',
        {
          ...valid,
          execution: {
            ...valid.execution,
            callStack: [{ sceneId: 'missing', pc: 0 }],
          },
        },
        'E_SAVE_TARGET',
      ],
    ];

    for (const [, record, code] of cases) {
      const target = createTestHarness({ story: choiceStory });
      await expect(target.runtime.restore(record)).rejects.toMatchObject({ code });
    }
  });

  it('rejects a pending choice that points at an invalid target', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story: choiceStory, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingChoice !== null);
    const record = harness.runtime.capture();
    presenter.pendingChoice?.resolve('a');
    await running;

    const pending = record.execution.pending;
    if (pending?.kind !== 'choice') throw new Error('expected pending choice');
    const corrupt: SaveRecordV1 = {
      ...record,
      execution: {
        ...record.execution,
        pending: {
          kind: 'choice',
          options: pending.options.map((option) => ({
            ...option,
            target: { scene: 'missing', pc: 0 },
          })),
        },
      },
    };

    const target = createTestHarness({ story: choiceStory });
    await expect(target.runtime.restore(corrupt)).rejects.toMatchObject({ code: 'E_SAVE_TARGET' });
  });

  it('warns but restores when the story fingerprint changed', async () => {
    const original = makeStory('fingerprint', [{ op: 'say', text: 'one' }, { op: 'end' }]);
    const source = createTestHarness({ story: original });
    await source.runtime.start();
    const record = source.runtime.capture();

    const warnings: unknown[][] = [];
    const logger: Logger = {
      debug() {},
      info() {},
      warn(...args: unknown[]) {
        warnings.push(args);
      },
      error() {},
    };
    const changed = makeStory('fingerprint', [{ op: 'say', text: 'two' }, { op: 'end' }]);
    const target = createTestHarness({ story: changed, logger });
    await target.runtime.restore(record);
    expect(target.runtime.status).toBe('finished');
    expect(
      warnings.some((entry) => String(entry[0]).includes('fingerprint differs from current story')),
    ).toBe(true);
  });

  it('stops the active run before restoring', async () => {
    const presenter = new DeferredPresenter();
    const active = createTestHarness({ story: pendingStory, presenter });
    const running = active.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    const source = createTestHarness({ story: pendingStory });
    await source.runtime.start();
    const finished = source.runtime.capture();

    await active.runtime.restore(finished);
    await running;
    expect(active.runtime.status).toBe('finished');
    expect(presenter.cancelled).toBe(true);
    expect(active.runtime.capture().execution.finished).toBe(true);
  });

  it('accepts a program counter exactly at the end of a scene', async () => {
    const story = makeStory('pc-end', [{ op: 'end' }]);
    const source = createTestHarness({ story });
    await source.runtime.start();
    const record = source.runtime.capture();
    const edge: SaveRecordV1 = {
      ...record,
      execution: { ...record.execution, pc: 1, finished: false, pending: null },
    };
    const target = createTestHarness({ story });
    await target.runtime.restore(edge);
    await waitFor(() => target.runtime.status === 'finished');
    expect(target.runtime.capture().execution.finished).toBe(true);
  });
});

describe('lifecycle serialization', () => {
  it('queues start behind an in-flight restore instead of interleaving', async () => {
    const { record, presenter, running, harness } = await capturePendingSay(pendingStory);
    presenter.pendingSay?.resolve('advance');
    await running;

    const errors: unknown[] = [];
    const starts: Array<{ sceneId: string; restore: boolean }> = [];
    const offError = harness.runtime.on('runtime:error', (error) => errors.push(error));
    const offStart = harness.runtime.on('story:start', (payload) => {
      starts.push(payload as { sceneId: string; restore: boolean });
    });

    // Issued in the same tick: restore's setup must fully finish (including
    // its resumed run parking on the restored say) before start's setup runs.
    const restoring = harness.runtime.restore(record);
    const starting = harness.runtime.start();
    await waitFor(() => presenter.says.length === 3 && presenter.pendingSay !== null);
    presenter.pendingSay?.resolve('advance');
    await Promise.all([restoring, starting]);

    expect(errors).toHaveLength(0);
    expect(harness.runtime.status).toBe('finished');
    // First run, then the restored pending say replayed once, then the fresh
    // run from the entry scene — one active run loop at any time.
    expect(presenter.says.map((line) => line.text)).toEqual(['waiting', 'waiting', 'waiting']);
    expect(starts).toEqual([
      { sceneId: 'main', restore: true },
      { sceneId: 'main', restore: false },
    ]);
    offError();
    offStart();
  });
});

describe('fresh-run resets', () => {
  it('fires on fresh starts but never on restores', async () => {
    let freshCount = 0;
    const plugin: import('@rose/plugin-sdk').Plugin = {
      id: 'fresh-plugin',
      setup(context) {
        context.onFreshRun(() => {
          freshCount += 1;
        });
      },
    };
    const harness = createTestHarness({
      story: makeStory('fresh-resets', [{ op: 'say', text: 'one' }, { op: 'end' }]),
      plugins: [plugin],
    });
    await harness.runtime.start();
    expect(freshCount).toBe(1);

    const record = harness.runtime.capture();
    await harness.runtime.restore(record);
    // Restores must not fire fresh-run resets.
    expect(freshCount).toBe(1);

    // A new fresh run fires again.
    await harness.runtime.start();
    expect(freshCount).toBe(2);
    await harness.runtime.stop();
  });
});
