import { describe, expect, it } from 'vitest';
import type { SayOutcome } from '@rose/plugin-sdk';
import type { StorySource } from '../src/script';
import { FakePresenter, createTestHarness } from '../src/testing';

const story: StorySource = {
  format: 'lp-story-source',
  id: 'interpreter-test',
  version: 1,
  title: 'Interpreter Test',
  entry: 'main',
  variables: { flag: false, count: 0 },
  characters: { narrator: { name: 'Narrator' } },
  scenes: {
    main: {
      commands: [
        { op: 'set', variable: 'flag', value: { kind: 'lit', value: true } },
        { op: 'say', speaker: 'narrator', text: 'before' },
        {
          op: 'if',
          cond: { kind: 'var', name: 'flag' },
          then: [{ op: 'say', speaker: 'narrator', text: 'then' }],
          else: [{ op: 'say', speaker: 'narrator', text: 'else' }],
        },
        { op: 'call', to: 'sub' },
        {
          op: 'choice',
          prompt: 'pick',
          options: [
            {
              id: 'a',
              text: 'A',
              body: [
                {
                  op: 'set',
                  variable: 'count',
                  value: {
                    kind: 'binary',
                    op: '+',
                    left: { kind: 'var', name: 'count' },
                    right: { kind: 'lit', value: 1 },
                  },
                },
              ],
            },
            {
              id: 'b',
              text: 'B',
              body: [{ op: 'set', variable: 'count', value: { kind: 'lit', value: 99 } }],
            },
          ],
        },
        { op: 'say', speaker: 'narrator', text: 'after' },
        { op: 'end' },
      ],
    },
    sub: {
      commands: [{ op: 'say', speaker: 'narrator', text: 'sub' }, { op: 'return' }],
    },
  },
};

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for condition.');
}

describe('Runtime interpreter', () => {
  it('runs branches, call/return, and choices', async () => {
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();

    expect(harness.runtime.status).toBe('finished');
    expect(presenter.says.map((line) => line.text)).toEqual(['before', 'then', 'sub', 'after']);
    expect(presenter.choices).toHaveLength(1);
    expect(presenter.choices[0]?.prompt).toBe('pick');

    const save = harness.runtime.capture();
    expect(save.execution.vars.flag).toBe(true);
    expect(save.execution.vars.count).toBe(1);
    expect(save.execution.finished).toBe(true);
  });

  it('applies a selected choice', async () => {
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    presenter.choiceAnswers.push('b');
    await harness.runtime.start();

    const save = harness.runtime.capture();
    expect(save.execution.vars.count).toBe(99);
  });

  it('captures a pending say for save games', async () => {
    const pendingStory: StorySource = {
      format: 'lp-story-source',
      id: 'pending-test',
      version: 1,
      title: 'Pending Test',
      entry: 'main',
      characters: { narrator: { name: 'Narrator' } },
      scenes: {
        main: {
          commands: [{ op: 'say', speaker: 'narrator', text: 'waiting' }, { op: 'end' }],
        },
      },
    };

    const presenter = new FakePresenter();
    let resolveSay: ((outcome: SayOutcome) => void) | null = null;
    presenter.say = (line) => {
      presenter.says.push(line);
      return new Promise<SayOutcome>((resolve) => {
        resolveSay = resolve;
      });
    };

    const harness = createTestHarness({ story: pendingStory, presenter });
    const run = harness.runtime.start();
    await waitFor(() => resolveSay !== null);

    const record = harness.runtime.capture();
    expect(record.format).toBe('lp-save');
    expect(record.story.id).toBe('pending-test');
    expect(record.execution.pc).toBe(1);
    expect(record.execution.pending?.kind).toBe('say');
    if (record.execution.pending?.kind === 'say') {
      expect(record.execution.pending.line.text).toBe('waiting');
    }

    resolveSay?.('advance');
    await run;
    expect(harness.runtime.status).toBe('finished');
  });
});
