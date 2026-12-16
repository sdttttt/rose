/**
 * seen-tracker plugin tests.
 *
 * Verifies read-state recording through real runs, service queries, and
 * save/restore round-trips (pluginData sync).
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness, FakePresenter } from '@rose/runtime/testing';
import { compileStory } from '@rose/runtime';
import { SeenServiceToken, createSeenTrackerPlugin } from '../src/seen-tracker';

function makeStory(
  commands: Array<Record<string, unknown>>,
  id = 'seen',
): ReturnType<typeof compileStory> {
  return compileStory({
    format: 'lp-story-source',
    id,
    version: 1,
    title: id,
    entry: 'main',
    characters: { narrator: { name: 'Narrator' } },
    scenes: { main: { commands: commands as never } },
  });
}

describe('seen-tracker', () => {
  it('records lines and choices seen during a run', async () => {
    const story = makeStory([
      { op: 'say', text: 'first', speaker: 'narrator' },
      { op: 'say', text: 'second' },
      {
        op: 'choice',
        options: [
          { id: 'a', text: 'A', body: [{ op: 'end' }] },
          { id: 'b', text: 'B', body: [{ op: 'end' }] },
        ],
      },
    ]);
    const harness = createTestHarness({ story, plugins: [createSeenTrackerPlugin()] });
    // Plugin setup is async; the service only exists after `ready`.
    await harness.runtime.ready;
    const seen = harness.runtime.services.get(SeenServiceToken);
    expect(seen.stats()).toEqual({ lines: 0, choices: 0 });

    await harness.runtime.start();
    expect(seen.isLineSeen('Narrator', 'first')).toBe(true);
    expect(seen.isLineSeen(undefined, 'second')).toBe(true);
    expect(seen.isLineSeen('Narrator', 'second')).toBe(false);
    expect(seen.isChoiceSeen('a')).toBe(true);
    expect(seen.isChoiceSeen('b')).toBe(false);
    expect(seen.stats()).toEqual({ lines: 2, choices: 1 });
  });

  it('syncs read state through save data; restores keep the saved set', async () => {
    const story = makeStory([{ op: 'say', text: 'only line' }, { op: 'end' }]);
    const source = createTestHarness({ story, plugins: [createSeenTrackerPlugin()] });
    await source.runtime.ready;
    await source.runtime.start();
    const record = source.runtime.capture();
    expect(record.pluginData?.['avg.seen-tracker']).toBeDefined();

    // A fresh runtime restores the saved set, not the source's newer set.
    const target = createTestHarness({ story, plugins: [createSeenTrackerPlugin()] });
    await target.runtime.ready;
    const targetSeen = target.runtime.services.get(SeenServiceToken);
    expect(targetSeen.isLineSeen(undefined, 'only line')).toBe(false);
    await target.runtime.restore(record);
    expect(targetSeen.isLineSeen(undefined, 'only line')).toBe(true);
    expect(targetSeen.stats().lines).toBe(1);
  });

  it('deduplicates repeated identical lines', async () => {
    const story = makeStory([
      { op: 'say', text: 'echo' },
      { op: 'say', text: 'echo' },
      { op: 'say', text: 'echo', speaker: 'narrator' },
    ]);
    const harness = createTestHarness({ story, plugins: [createSeenTrackerPlugin()] });
    await harness.runtime.ready;
    await harness.runtime.start();
    // speaker+text keys: plain 'echo' twice collapse, narrator variant is distinct.
    expect(harness.runtime.services.get(SeenServiceToken).stats().lines).toBe(2);
  });
});

describe('seen-tracker skipUnread', () => {
  it('spares unseen lines from skip mode and fast-forwards seen ones', async () => {
    const presenter = new FakePresenter();
    const harness = createTestHarness({
      story: makeStory(
        [{ op: 'say', text: 'hello', speaker: 'narrator' }, { op: 'end' }],
        'seen-skip',
      ),
      plugins: [createSeenTrackerPlugin({ skipUnread: true })],
      presenter,
    });
    harness.runtime.setModes({ skip: true });
    // `start()` resets modes, so flip skip from a plugin hook instead.
    harness.runtime.on('story:start', () => harness.runtime.setModes({ skip: true }));

    // First run: the line is unseen, so the policy spares it.
    await harness.runtime.start();
    expect(presenter.sayAllowSkips).toEqual([false]);

    // Second run over the same plugin state: the line has been seen.
    await harness.runtime.start();
    expect(presenter.sayAllowSkips).toEqual([false, undefined]);
  });
});
