import { describe, expect, it } from 'vitest';
import type { DebugService, DebugSnapshot } from '@rose/plugin-sdk';
import { DebugServiceToken } from '@rose/plugin-sdk';
import { createDebugPlugin } from '../src/plugins/debug/debug-plugin';
import { createTestHarness } from '../src/testing';
import type { TestHarness } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

const story = makeStory(
  'debug-svc',
  [
    { op: 'say', text: 'first', speaker: 'narrator' },
    { op: 'label', name: 'mark' },
    { op: 'set', variable: 'count', value: { kind: 'lit', value: 1 } },
    { op: 'say', text: 'second', speaker: 'narrator' },
    { op: 'jump', to: 'other#entry' },
  ],
  {
    characters: { narrator: { name: 'Narrator' } },
    scenes: {
      other: {
        commands: [
          { op: 'label', name: 'entry' },
          { op: 'set', variable: 'other', value: { kind: 'lit', value: true } },
          { op: 'end' },
        ],
      },
    },
  },
);

function getDebug(harness: TestHarness): DebugService {
  return harness.runtime.services.get(DebugServiceToken);
}

/** Starts a run and parks it at the `mark` breakpoint, past the first say. */
async function startPausedAtMark(
  presenter: DeferredPresenter,
): Promise<{ harness: TestHarness; debug: DebugService; running: Promise<void> }> {
  const harness = createTestHarness({
    story,
    presenter,
    plugins: [createDebugPlugin()],
  });
  // Plugin setup is async; the debug service exists once setup finishes.
  await harness.runtime.ready;
  const debug = getDebug(harness);
  debug.setBreakpoints([{ sceneId: 'main', label: 'mark' }]);
  const running = harness.runtime.start();
  await waitFor(() => presenter.pendingSay !== null);
  presenter.pendingSay?.resolve('advance');
  await waitFor(() => harness.runtime.inspect().paused);
  return { harness, debug, running };
}

describe('DebugService', () => {
  it('pauses before the breakpointed instruction and resumes to the end', async () => {
    const presenter = new DeferredPresenter();
    const { debug, running } = await startPausedAtMark(presenter);

    const snapshot = debug.inspect();
    expect(snapshot.paused).toBe(true);
    expect(snapshot.status).toBe('running');
    expect(snapshot.sceneId).toBe('main');
    // Labels emit no instruction: `mark` points at the `set` at index 1.
    expect(snapshot.pc).toBe(1);
    expect(snapshot.pending).toBeNull();

    debug.resume();
    // `pendingSay` stays set from the first line, so count says instead.
    await waitFor(() => presenter.says.length >= 2);
    presenter.pendingSay?.resolve('advance');
    await running;

    expect(debug.inspect()).toMatchObject({ paused: false, status: 'finished' });
  });

  it('executes exactly one instruction per step', async () => {
    const presenter = new DeferredPresenter();
    const { debug, running } = await startPausedAtMark(presenter);

    debug.step();
    await waitFor(() => debug.inspect().paused && debug.inspect().pc === 2);

    const snapshot = debug.inspect();
    expect(snapshot.paused).toBe(true);
    expect(snapshot.pc).toBe(2);
    // The stepped instruction was the `set` at the breakpoint.
    expect(snapshot.vars).toEqual({ count: 1 });

    debug.resume();
    await waitFor(() => presenter.says.length >= 2);
    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('throws when stepping without a paused run', async () => {
    const harness = createTestHarness({
      story: makeStory('debug-nopause', [{ op: 'end' }]),
      plugins: [createDebugPlugin()],
    });
    await harness.runtime.ready;
    const debug = getDebug(harness);

    expect(() => debug.step()).toThrowError(/not paused/);
    // Resuming an unpaused run is a no-op, not an error.
    debug.resume();
  });

  it('jumps to a label, keeps the pause, and steps from there', async () => {
    const presenter = new DeferredPresenter();
    const { debug, running } = await startPausedAtMark(presenter);

    debug.jumpToLabel('other', 'entry');
    await waitFor(() => debug.inspect().sceneId === 'other');

    let snapshot = debug.inspect();
    expect(snapshot.sceneId).toBe('other');
    // `entry` labels the first instruction of `other`.
    expect(snapshot.pc).toBe(0);
    expect(snapshot.paused).toBe(true);

    debug.step();
    await waitFor(() => debug.inspect().paused && debug.inspect().pc === 1);
    snapshot = debug.inspect();
    expect(snapshot.vars).toEqual({ other: true });

    debug.resume();
    await running;
    expect(debug.inspect().status).toBe('finished');
  });

  it('writes story variables and emits debug:vars', async () => {
    const presenter = new DeferredPresenter();
    const { harness, debug, running } = await startPausedAtMark(presenter);

    // Step past the `set count = 1` instruction first, so the write survives.
    debug.step();
    await waitFor(() => debug.inspect().paused && debug.inspect().pc === 2);

    const events: unknown[] = [];
    harness.runtime.on('debug:vars', (payload) => events.push(payload));
    debug.setVar('count', 42);

    expect(events).toEqual([{ name: 'count', value: 42 }]);
    expect(debug.inspect().vars).toEqual({ count: 42 });

    debug.resume();
    await waitFor(() => presenter.says.length >= 2);
    presenter.pendingSay?.resolve('advance');
    await running;
    // The jump target `other` sets its own variable before ending.
    expect(debug.inspect().vars).toEqual({ count: 42, other: true });
  });

  it('notifies subscribers on pauses and variable writes', async () => {
    const presenter = new DeferredPresenter();
    const { debug, running } = await startPausedAtMark(presenter);

    const snapshots: DebugSnapshot[] = [];
    const unsubscribe = debug.subscribe((snapshot) => snapshots.push(snapshot));
    debug.setVar('count', 7);
    debug.resume();

    expect(snapshots.length).toBeGreaterThanOrEqual(2);
    expect(snapshots.some((snapshot) => snapshot.paused && snapshot.sceneId === 'main')).toBe(true);
    expect(snapshots.some((snapshot) => snapshot.vars.count === 7)).toBe(true);

    unsubscribe();
    const countAfter = snapshots.length;
    await waitFor(() => presenter.says.length >= 2);
    presenter.pendingSay?.resolve('advance');
    await running;
    expect(snapshots.length).toBe(countAfter);
  });

  it('emits debug:paused and keeps breakpoints across restarts', async () => {
    const presenter = new DeferredPresenter();
    const { harness, debug, running } = await startPausedAtMark(presenter);

    // The helper's pause fired before this subscription, so trigger another
    // one by stepping to the next boundary.
    const pauses: unknown[] = [];
    harness.runtime.on('debug:paused', (payload) => pauses.push(payload));
    debug.step();
    await waitFor(() => debug.inspect().paused && debug.inspect().pc === 2);
    expect(pauses).toEqual([{ sceneId: 'main', pc: 2 }]);

    debug.resume();
    await waitFor(() => presenter.says.length >= 2);
    presenter.pendingSay?.resolve('advance');
    await running;

    // A second run hits the breakpoint again; breakpoints survive restarts.
    const secondPresenter = new DeferredPresenter();
    const secondHarness = createTestHarness({
      story,
      presenter: secondPresenter,
      plugins: [createDebugPlugin()],
    });
    await secondHarness.runtime.ready;
    const secondDebug = getDebug(secondHarness);
    secondDebug.setBreakpoints([{ sceneId: 'main', label: 'mark' }]);
    const secondRun = secondHarness.runtime.start();
    await waitFor(() => secondPresenter.pendingSay !== null);
    secondPresenter.pendingSay?.resolve('advance');
    await waitFor(() => secondHarness.runtime.inspect().paused);
    expect(secondHarness.runtime.inspect().pc).toBe(1);

    secondDebug.resume();
    await waitFor(() => secondPresenter.says.length >= 2);
    secondPresenter.pendingSay?.resolve('advance');
    await secondRun;
  });

  it('validates scenes, labels, and breakpoint shapes', async () => {
    const harness = createTestHarness({
      story,
      plugins: [createDebugPlugin()],
    });
    await harness.runtime.ready;
    const debug = getDebug(harness);

    expect(() => debug.setBreakpoints([{ sceneId: 'nope', label: 'mark' }])).toThrowError(
      /Unknown scene/,
    );
    expect(() => debug.setBreakpoints([{ sceneId: 'main', label: 'nope' }])).toThrowError(
      /Unknown label/,
    );
    expect(() => debug.setBreakpoints([{ sceneId: 'main', pc: 99 }])).toThrowError(/in-range/);

    expect(() => debug.jumpToLabel('main', 'nope')).toThrowError(/Unknown label/);
    expect(() => debug.jumpToLabel('nope', 'mark')).toThrowError(/Unknown scene/);
    expect(() => debug.jumpToLabel('main', 'mark')).toThrowError(/before the story starts/);
    expect(() => debug.setVar('count', 1)).toThrowError(/before the story starts/);
  });

  it('is absent when the plugin is not registered', () => {
    const harness = createTestHarness({
      story: makeStory('debug-absent', [{ op: 'end' }]),
    });
    expect(harness.runtime.services.tryGet(DebugServiceToken)).toBeUndefined();
  });
});
