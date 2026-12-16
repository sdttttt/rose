/**
 * Policy extension points: the three catalogued `policy:*` bail dispatches.
 *
 * Without subscribers every policy passes and behavior matches a runtime
 * without them; a `false` verdict spares a line from skip mode (and that
 * verdict travels inside the save snapshot), and a choice-filter verdict may
 * reorder or remove visible options.
 */

import { describe, expect, it } from 'vitest';
import type { Logger, Plugin, PresenterPort, SayOutcome } from '@rose/plugin-sdk';
import { createTestHarness, FakePresenter } from '../src/testing';
import { makeStory } from './helpers';

function recordingLogger(): { logger: Logger; warnings: unknown[][] } {
  const warnings: unknown[][] = [];
  return {
    warnings,
    logger: {
      debug() {},
      info() {},
      warn(...args: unknown[]) {
        warnings.push(args);
      },
      error() {},
    },
  };
}

describe('policy:skip-line', () => {
  /** Starts skip mode from inside a plugin: `start()` resets modes before the run. */
  function skipModePlugin(): Plugin {
    return {
      id: 'skip-mode',
      setup(context) {
        context.track(
          context.hooks.on('story:start', () => context.runtime.setModes({ skip: true })),
        );
      },
    };
  }

  it('lets a policy spare specific lines from skip mode', async () => {
    const presenter = new FakePresenter();
    const harness = createTestHarness({
      story: makeStory('skip-policy', [
        { op: 'say', text: 'first' },
        { op: 'say', text: 'second' },
        { op: 'end' },
      ]),
      presenter,
      plugins: [
        skipModePlugin(),
        {
          id: 'veto-first',
          setup(context) {
            context.track(
              context.hooks.on('policy:skip-line', (payload) =>
                payload.text === 'first' ? false : undefined,
              ),
            );
          },
        },
      ],
    });
    await harness.runtime.start();
    expect(presenter.sayAllowSkips).toEqual([false, undefined]);
  });

  it('is not consulted outside skip mode', async () => {
    const calls: unknown[] = [];
    const harness = createTestHarness({
      story: makeStory('skip-off', [{ op: 'say', text: 'line' }, { op: 'end' }]),
      plugins: [
        {
          id: 'spy',
          setup(context) {
            context.track(
              context.hooks.on('policy:skip-line', (payload) => {
                calls.push(payload);
                return undefined;
              }),
            );
          },
        },
      ],
    });
    await harness.runtime.start();
    expect(calls).toEqual([]);
  });

  it('persists the verdict inside the pending save snapshot', async () => {
    let release: ((outcome: SayOutcome) => void) | null = null;
    const blocking: PresenterPort = {
      say(line, options) {
        void line;
        void options;
        return new Promise<SayOutcome>((resolve) => {
          release = resolve;
        });
      },
      choose(prompt, options) {
        void prompt;
        return Promise.resolve(options[0]?.id ?? '');
      },
      wait: () => Promise.resolve(),
      setModes() {},
      cancel() {},
    };
    const harness = createTestHarness({
      story: makeStory('skip-save', [{ op: 'say', text: 'held' }, { op: 'end' }]),
      presenter: blocking,
      plugins: [
        skipModePlugin(),
        {
          id: 'veto-all',
          setup(context) {
            context.track(context.hooks.on('policy:skip-line', () => false));
          },
        },
      ],
    });
    const run = harness.runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const record = harness.runtime.capture();
    expect(record.execution.pending).toMatchObject({ kind: 'say', allowSkip: false });
    release?.('advance');
    await run;
  });
});

describe('policy:choice-filter', () => {
  function filterPlugin(verdict: unknown): Plugin {
    return {
      id: 'filter',
      setup(context) {
        context.track(
          context.hooks.on(
            'policy:choice-filter',
            () => verdict as unknown as string[] | undefined,
          ),
        );
      },
    };
  }

  const choiceStory = () =>
    makeStory('choice-filter', [
      {
        op: 'choice',
        prompt: 'pick',
        options: [
          { id: 'a', text: 'A', body: [{ op: 'say', text: 'picked-a' }, { op: 'end' }] },
          { id: 'b', text: 'B', body: [{ op: 'end' }] },
          { id: 'c', text: 'C', body: [{ op: 'end' }] },
        ],
      },
      { op: 'end' },
    ]);

  it('reorders and filters the visible set by id', async () => {
    const presenter = new FakePresenter();
    presenter.choiceAnswers.push('a');
    const shown: unknown[] = [];
    const harness = createTestHarness({
      story: choiceStory(),
      presenter,
      plugins: [filterPlugin(['c', 'a'])],
    });
    harness.runtime.on('choice:show', (payload) => shown.push(payload.options));
    await harness.runtime.start();
    expect(presenter.choices[0]?.options.map((option) => option.id)).toEqual(['c', 'a']);
    expect(shown).toEqual([
      [
        { id: 'c', text: 'C' },
        { id: 'a', text: 'A' },
      ],
    ]);
    // Choosing 'a' still jumps to its own body.
    expect(presenter.says.map((line) => line.text)).toEqual(['picked-a']);
    expect(harness.runtime.status).toBe('finished');
  });

  it('rejects invalid verdicts and keeps the original set', async () => {
    const invalid: unknown[] = [['zzz'], ['a', 'a'], [], 'nope', ['a', 42], ['a', 'b', 'c', 'a']];
    for (const verdict of invalid) {
      const { logger, warnings } = recordingLogger();
      const presenter = new FakePresenter();
      presenter.choiceAnswers.push('b');
      const harness = createTestHarness({
        story: choiceStory(),
        presenter,
        plugins: [filterPlugin(verdict)],
        logger,
      });
      await harness.runtime.start();
      expect(
        presenter.choices[0]?.options.map((option) => option.id),
        `verdict: warn on ${JSON.stringify(verdict)}`,
      ).toEqual(['a', 'b', 'c']);
      expect(warnings.length, `verdict logged: ${JSON.stringify(verdict)}`).toBeGreaterThan(0);
    }
  });

  it('keeps the original set when no subscriber answers', async () => {
    const presenter = new FakePresenter();
    presenter.choiceAnswers.push('c');
    const harness = createTestHarness({ story: choiceStory(), presenter });
    await harness.runtime.start();
    expect(presenter.choices[0]?.options.map((option) => option.id)).toEqual(['a', 'b', 'c']);
  });
});
