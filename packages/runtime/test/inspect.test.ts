import { describe, expect, it } from 'vitest';
import { createTestHarness } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

describe('Runtime.inspect', () => {
  it('returns an idle snapshot before the story starts', () => {
    const harness = createTestHarness({
      story: makeStory('inspect-idle', [{ op: 'end' }]),
    });

    expect(harness.runtime.inspect()).toEqual({
      status: 'idle',
      paused: false,
      sceneId: null,
      pc: -1,
      callStack: [],
      vars: {},
      pending: null,
    });
  });

  it('reports scene, pc, vars, and a say summary while waiting', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story: makeStory('inspect-say', [{ op: 'say', text: '晚安', speaker: 'prince' }], {
        variables: { stars: 3 },
        characters: { prince: { name: '小王子' } },
      }),
      presenter,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    expect(harness.runtime.inspect()).toEqual({
      status: 'waiting',
      paused: false,
      sceneId: 'main',
      pc: 1,
      callStack: [],
      vars: { stars: 3 },
      pending: { kind: 'say', summary: '小王子: 晚安' },
    });

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('includes the call stack while executing a called scene', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story: makeStory('inspect-call', [{ op: 'call', to: 'sub' }, { op: 'end' }], {
        scenes: { sub: { commands: [{ op: 'say', text: 'inside' }] } },
      }),
      presenter,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    const snapshot = harness.runtime.inspect();
    expect(snapshot.sceneId).toBe('sub');
    expect(snapshot.callStack).toEqual([{ sceneId: 'main', pc: 1 }]);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('summarizes wait and choice pending work', async () => {
    const presenter = new DeferredPresenter();
    presenter.choiceAnswers.push('rose');
    const harness = createTestHarness({
      story: makeStory('inspect-pending', [
        { op: 'wait', ms: 500 },
        {
          op: 'choice',
          prompt: '回答',
          options: [
            { id: 'rose', text: '玫瑰', body: [{ op: 'end' }] },
            { id: 'sheep', text: '羊', body: [{ op: 'end' }] },
          ],
        },
      ]),
      presenter,
    });

    const running = harness.runtime.start();
    await waitFor(() => harness.runtime.inspect().pending?.kind === 'wait');
    expect(harness.runtime.inspect().pending).toEqual({
      kind: 'wait',
      summary: '500ms remaining',
    });

    presenter.pendingWait?.resolve();
    await waitFor(() => harness.runtime.inspect().pending?.kind === 'choice');
    expect(harness.runtime.inspect().pending).toEqual({
      kind: 'choice',
      summary: '回答 [玫瑰 / 羊]',
    });

    presenter.pendingChoice?.resolve('rose');
    await running;
  });

  it('returns copies so callers cannot mutate interpreter state', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story: makeStory('inspect-clone', [{ op: 'say', text: 'x' }], { variables: { a: 1 } }),
      presenter,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    const first = harness.runtime.inspect();
    first.vars.a = 99;
    first.callStack.push({ sceneId: 'fake', pc: 0 });

    const second = harness.runtime.inspect();
    expect(second.vars).toEqual({ a: 1 });
    expect(second.callStack).toEqual([]);

    presenter.pendingSay?.resolve('advance');
    await running;
  });

  it('reports finished status after the run ends', async () => {
    const harness = createTestHarness({
      story: makeStory('inspect-end', [{ op: 'end' }]),
    });
    await harness.runtime.start();

    const snapshot = harness.runtime.inspect();
    expect(snapshot.status).toBe('finished');
    expect(snapshot.pending).toBeNull();
  });
});
