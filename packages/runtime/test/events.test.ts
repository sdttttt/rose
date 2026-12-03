import { describe, expect, it } from 'vitest';
import type { SaveRecordV1 } from '@rose/plugin-sdk';
import { createTestHarness, FakePresenter } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

const story = makeStory(
  'events',
  [
    { op: 'say', text: 'main line', speaker: 'narrator' },
    { op: 'jump', to: 'other' },
  ],
  {
    characters: { narrator: { name: 'Narrator' } },
    scenes: {
      other: {
        commands: [{ op: 'say', text: 'other line' }, { op: 'end' }],
      },
    },
  },
);

describe('runtime events', () => {
  it('emits story, scene, and say events in order', async () => {
    const harness = createTestHarness({ story });
    const types = ['story:start', 'scene:enter', 'scene:exit', 'say:show', 'story:end'] as const;
    const events: Array<{ type: string; payload: unknown }> = [];
    for (const type of types) {
      harness.runtime.on(type, (payload) => events.push({ type, payload }));
    }

    await harness.runtime.start();

    expect(events.map((event) => event.type)).toEqual([
      'story:start',
      'scene:enter',
      'say:show',
      'scene:exit',
      'scene:enter',
      'say:show',
      'story:end',
    ]);
    expect(events[0]?.payload).toEqual({ sceneId: 'main', restore: false });
    expect(events[1]?.payload).toEqual({ sceneId: 'main' });
    expect(events[2]?.payload).toMatchObject({
      sceneId: 'main',
      speaker: 'Narrator',
      text: 'main line',
    });
    expect(events[3]?.payload).toEqual({ sceneId: 'main' });
    expect(events[4]?.payload).toEqual({ sceneId: 'other' });
    expect(events[5]?.payload).toMatchObject({ sceneId: 'other', text: 'other line' });
    expect(events[6]?.payload).toEqual({ sceneId: 'other' });
    const sayEvent = events[2]?.payload as { at?: unknown } | undefined;
    expect(typeof sayEvent?.at).toBe('number');
  });

  it('emits load and restore-start events when restoring', async () => {
    const restoreStory = makeStory(
      'events-restore',
      [{ op: 'say', text: 'pending line', speaker: 'narrator' }, { op: 'end' }],
      { characters: { narrator: { name: 'Narrator' } } },
    );
    const presenter = new DeferredPresenter();
    const source = createTestHarness({ story: restoreStory, presenter });
    const running = source.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);
    const record = source.runtime.capture();
    presenter.pendingSay?.resolve('advance');
    await running;

    const target = createTestHarness({ story: restoreStory });
    const events: Array<{ type: string; payload: unknown }> = [];
    for (const type of [
      'load:before',
      'load:after',
      'story:start',
      'say:show',
      'story:end',
    ] as const) {
      target.runtime.on(type, (payload) => events.push({ type, payload }));
    }

    await target.runtime.restore(record);
    await waitFor(() => target.runtime.status === 'finished');

    expect(events.map((event) => event.type)).toEqual([
      'load:before',
      'load:after',
      'story:start',
      'story:end',
    ]);
    expect(events[2]?.payload).toEqual({ sceneId: 'main', restore: true });
    expect(events[3]?.payload).toEqual({ sceneId: 'main' });
  });

  it('merges runtime mode updates and reports them', async () => {
    const harness = createTestHarness({ story: makeStory('modes', [{ op: 'end' }]) });
    const modes: unknown[] = [];
    harness.runtime.on('mode:change', (payload) => modes.push(payload));

    harness.runtime.setModes({ auto: true });
    expect((harness.presenter as FakePresenter).modes).toEqual({ auto: true, skip: false });
    harness.runtime.setModes({ skip: true });
    expect((harness.presenter as FakePresenter).modes).toEqual({ auto: true, skip: true });
    harness.runtime.setModes({ auto: false });
    expect((harness.presenter as FakePresenter).modes).toEqual({ auto: false, skip: true });
    expect(modes).toEqual([
      { auto: true, skip: false },
      { auto: true, skip: true },
      { auto: false, skip: true },
    ]);
  });

  it('does not emit scene:enter when restoring a save', async () => {
    const done = createTestHarness({ story });
    await done.runtime.start();
    const record: SaveRecordV1 = done.runtime.capture();

    const target = createTestHarness({ story });
    let enters = 0;
    target.runtime.on('scene:enter', () => {
      enters += 1;
    });
    await target.runtime.restore(record);
    expect(enters).toBe(0);
  });
});
