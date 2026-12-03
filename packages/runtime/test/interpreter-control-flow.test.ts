import { describe, expect, it } from 'vitest';
import { ExpressionError } from '../src/script/expr';
import { createTestHarness, FakePresenter } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

describe('interpreter control flow', () => {
  it('executes if/else branches based on variables', async () => {
    const story = makeStory('branch', [
      { op: 'set', variable: 'flag', value: { kind: 'lit', value: false } },
      {
        op: 'if',
        cond: { kind: 'var', name: 'flag' },
        then: [{ op: 'say', text: 'then' }],
        else: [{ op: 'say', text: 'else' }],
      },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
    expect(presenter.says.map((line) => line.text)).toEqual(['else']);
  });

  it('clears the call stack on a cross-scene jump', async () => {
    const story = makeStory(
      'jump-clears',
      [{ op: 'call', to: 'sub' }, { op: 'say', text: 'back' }, { op: 'end' }],
      {
        scenes: {
          main: {
            commands: [{ op: 'call', to: 'sub' }, { op: 'say', text: 'back' }, { op: 'end' }],
          },
          sub: {
            commands: [
              { op: 'say', text: 'sub' },
              { op: 'jump', to: 'other' },
            ],
          },
          other: {
            commands: [{ op: 'say', text: 'other' }, { op: 'end' }],
          },
        },
      },
    );
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    expect(presenter.says.map((line) => line.text)).toEqual(['sub', 'other']);
    expect(harness.runtime.capture().execution.callStack).toEqual([]);
  });

  it('finishes when return is executed without a call', async () => {
    const harness = createTestHarness({ story: makeStory('bare-return', [{ op: 'return' }]) });
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
  });

  it('returns automatically when a called scene falls off its end', async () => {
    const story = makeStory(
      'fall-off',
      [{ op: 'call', to: 'sub' }, { op: 'say', text: 'back' }, { op: 'end' }],
      {
        scenes: {
          main: {
            commands: [{ op: 'call', to: 'sub' }, { op: 'say', text: 'back' }, { op: 'end' }],
          },
          sub: { commands: [{ op: 'say', text: 'sub' }] },
        },
      },
    );
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    expect(presenter.says.map((line) => line.text)).toEqual(['sub', 'back']);
  });

  it('filters choice options with when and once', async () => {
    const story = makeStory(
      'choice-filter',
      [
        { op: 'label', name: 'start' },
        {
          op: 'choice',
          options: [
            { id: 'a', text: 'A', once: true, body: [] },
            {
              id: 'b',
              text: 'B',
              body: [{ op: 'set', variable: 'done', value: { kind: 'lit', value: true } }],
            },
            {
              id: 'hidden',
              text: 'Hidden',
              if: { kind: 'lit', value: false },
              body: [],
            },
          ],
        },
        {
          op: 'if',
          cond: { kind: 'var', name: 'done' },
          then: [{ op: 'end' }],
        },
        { op: 'jump', to: '#start' },
      ],
      { variables: { done: false } },
    );
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    expect(presenter.choices).toHaveLength(2);
    expect(presenter.choices[0]?.options.map((option) => option.id)).toEqual(['a', 'b']);
    expect(presenter.choices[1]?.options.map((option) => option.id)).toEqual(['b']);
    expect(harness.runtime.capture().execution.usedChoices).toEqual(['a', 'b']);
  });

  it('skips a choice with no visible options and continues', async () => {
    const story = makeStory('choice-empty', [
      {
        op: 'choice',
        options: [
          {
            id: 'hidden',
            text: 'Hidden',
            if: { kind: 'lit', value: false },
            body: [{ op: 'say', text: 'never' }],
          },
        ],
      },
      { op: 'say', text: 'after' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    expect(presenter.choices).toEqual([]);
    expect(presenter.says.map((line) => line.text)).toEqual(['after']);
  });

  it('emits choice hooks and records the selected option', async () => {
    const story = makeStory('choice-hooks', [
      {
        op: 'choice',
        prompt: 'pick',
        options: [
          { id: 'a', text: 'A', body: [{ op: 'say', text: 'chose a' }] },
          { id: 'b', text: 'B', body: [{ op: 'say', text: 'chose b' }] },
        ],
      },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    const shows: unknown[] = [];
    const selects: unknown[] = [];
    harness.runtime.on('choice:show', (payload) => shows.push(payload));
    harness.runtime.on('choice:select', (payload) => selects.push(payload));

    await harness.runtime.start();
    expect(shows).toEqual([
      {
        prompt: 'pick',
        options: [
          { id: 'a', text: 'A' },
          { id: 'b', text: 'B' },
        ],
      },
    ]);
    expect(selects).toEqual([{ id: 'a', text: 'A' }]);
    expect(harness.runtime.capture().execution.usedChoices).toEqual(['a']);
  });

  it('turns off auto and skip modes when a choice appears', async () => {
    const story = makeStory('choice-modes', [
      { op: 'say', text: 'before' },
      {
        op: 'choice',
        options: [{ id: 'a', text: 'A', body: [] }],
      },
      { op: 'end' },
    ]);
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story, presenter });
    const modes: unknown[] = [];
    harness.runtime.on('mode:change', (payload) => modes.push(payload));
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    harness.runtime.setModes({ auto: true, skip: true });
    expect(presenter.modes).toEqual({ auto: true, skip: true });

    presenter.pendingSay?.resolve('advance');
    await waitFor(() => presenter.pendingChoice !== null);
    expect(presenter.modes).toEqual({ auto: false, skip: false });

    presenter.pendingChoice?.resolve('a');
    await running;
    expect(modes).toContainEqual({ auto: false, skip: false });
  });

  it('reports expression errors through runtime:error', async () => {
    const story = makeStory('expr-error', [
      {
        op: 'set',
        variable: 'value',
        value: {
          kind: 'binary',
          op: '/',
          left: { kind: 'lit', value: 'text' },
          right: { kind: 'lit', value: 2 },
        },
      },
    ]);
    const harness = createTestHarness({ story });
    const errors: unknown[] = [];
    harness.runtime.on('runtime:error', (error) => errors.push(error));

    await expect(harness.runtime.start()).rejects.toThrow(ExpressionError);
    expect(harness.runtime.status).toBe('error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(ExpressionError);
  });
});
