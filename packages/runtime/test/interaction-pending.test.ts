/**
 * Plugin interaction pendings: commands declared `interact: true`.
 *
 * Unlike atomic commands, interactions park as a savable pending snapshot:
 * capture works while the interaction waits, and restoring such a save
 * re-runs the handler with the same args after plugin data has been
 * restored. Without the metadata the command keeps its atomic semantics.
 */

import { describe, expect, it } from 'vitest';
import type { CommandHandler, Plugin } from '@rose/plugin-sdk';
import { compileStory } from '../src/script/compile';
import { createRuntime } from '../src/public/runtime';
import {
  FakeAudio,
  FakeAssets,
  FakeClock,
  FakeEnv,
  FakePresenter,
  FakeStage,
  MemoryStorage,
} from '../src/testing';
import { makeStory, waitFor } from './helpers';

function compileWithInteraction(
  id: string,
  commands: Array<Record<string, unknown>>,
): ReturnType<typeof compileStory> {
  return compileStory(makeStory(id, commands as never), { customCommands: ['game.interact'] });
}

function buildRuntime(story: ReturnType<typeof compileStory>, plugins: Plugin[]) {
  const runtime = createRuntime({
    story,
    ports: {
      clock: new FakeClock(),
      env: new FakeEnv(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      assets: new FakeAssets(),
      stage: new FakeStage(),
      presenter: new FakePresenter(),
    },
    plugins,
    // Keep the test focused on the interaction path; no built-in plugins.
    disableBuiltins: ['settings', 'audio', 'save', 'history'],
  });
  return runtime;
}

const QUIZ_ARGS = { question: 'Pick', into: 'answer', options: [{ id: 'a', text: 'A' }] };

describe('plugin interaction pendings', () => {
  it('parks an interact command as a pending and settles it with the original args', async () => {
    const calls: Array<{ args: unknown; phase: string }> = [];
    const handler: CommandHandler = (args, commandContext) => {
      calls.push({ args, phase: 'run' });
      commandContext.setVar('answer', 'a');
    };
    const harnessPlugin: Plugin = {
      id: 'interact',
      setup(context) {
        context.track(context.commands.register('game.interact', handler, { interact: true }));
      },
    };
    const runtime = buildRuntime(
      compileWithInteraction('interact-basic', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [harnessPlugin],
    );
    await runtime.ready;
    runtime.on('command:before', () => calls.push({ phase: 'before' }));
    runtime.on('command:after', () => calls.push({ phase: 'after' }));

    await runtime.start();
    // Handler ran once with the exact instruction args; both events fired.
    expect(calls).toEqual([
      { phase: 'before' },
      { args: QUIZ_ARGS, phase: 'run' },
      { phase: 'after' },
    ]);
    expect(runtime.capture().execution.vars['answer']).toBe('a');
    expect(runtime.status).toBe('finished');
  });

  it('allows saving while the interaction waits and restores by re-running the handler', async () => {
    const events: string[] = [];
    const releases: Array<() => void> = [];
    const handler: CommandHandler = (args, commandContext) => {
      events.push(`run:${JSON.stringify(args)}`);
      return new Promise<void>((resolve) => {
        releases.push(() => {
          commandContext.setVar('answer', 'a');
          resolve();
        });
      });
    };
    const interactionPlugin: Plugin = {
      id: 'interact',
      setup(context) {
        context.track(context.commands.register('game.interact', handler, { interact: true }));
      },
      collectSaveData: () => ({ v: 1 }),
    };
    const runtime = buildRuntime(
      compileWithInteraction('interact-save', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [interactionPlugin],
    );
    await runtime.ready;
    const running = runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // Mid-interaction capture succeeds and snapshots the parked pending.
    const record = runtime.capture();
    expect(record.execution.pending).toMatchObject({
      kind: 'plugin',
      name: 'game.interact',
      data: QUIZ_ARGS,
    });
    expect(releases.length).toBe(1);

    // Restoring into another runtime replays plugin data first, then the
    // settle path re-runs the handler with the same args.
    const replay = buildRuntime(
      compileWithInteraction('interact-save', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [
        {
          id: 'interact',
          setup(context) {
            context.track(context.commands.register('game.interact', handler, { interact: true }));
          },
          restoreSaveData: () => events.push('pluginData'),
        },
      ],
    );
    await replay.ready;
    await replay.restore(record);
    const runEvent = `run:${JSON.stringify(QUIZ_ARGS)}`;
    expect(events).toEqual([runEvent, 'pluginData', runEvent]);
    expect(releases.length).toBe(2);

    // Finish both runs: release the original, then the replayed interaction.
    releases[0]?.();
    await running;
    releases[1]?.();
    await waitFor(() => replay.status === 'finished');
    expect(replay.capture().execution.vars['answer']).toBe('a');
  });

  it('keeps running when the interaction plugin is missing after a restore', async () => {
    let release: (() => void) | null = null;
    const handler: CommandHandler = () => {
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const runtime = buildRuntime(
      compileWithInteraction('interact-missing', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [
        {
          id: 'interact',
          setup(context) {
            context.track(context.commands.register('game.interact', handler, { interact: true }));
          },
        },
      ],
    );
    await runtime.ready;
    const running = runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const record = runtime.capture();

    // A runtime without the interaction plugin: settle skips with a warning.
    const bare = buildRuntime(
      compileWithInteraction('interact-missing', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [],
    );
    await bare.ready;
    await bare.restore(record);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(bare.status).toBe('finished');

    release?.();
    await running;
  });

  it('fails the run when the interaction handler throws', async () => {
    const handler: CommandHandler = () => {
      throw new Error('interaction exploded');
    };
    const runtime = buildRuntime(
      compileWithInteraction('interact-throw', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [
        {
          id: 'interact',
          setup(context) {
            context.track(context.commands.register('game.interact', handler, { interact: true }));
          },
        },
      ],
    );
    await runtime.ready;
    await expect(runtime.start()).rejects.toThrow('interaction exploded');
    expect(runtime.status).toBe('error');
  });

  it('aborts the parked handler when a restore lands on the same runtime', async () => {
    const events: string[] = [];
    let release: (() => void) | null = null;
    const handler: CommandHandler = (_args, commandContext) => {
      const offAbort = commandContext.signal.onAbort(() => {
        events.push('cleanup');
        release?.();
      });
      return new Promise<void>((resolve) => {
        release = () => {
          offAbort();
          resolve();
        };
      });
    };
    const runtime = buildRuntime(
      compileWithInteraction('interact-abort', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [
        {
          id: 'interact',
          setup(context) {
            context.track(context.commands.register('game.interact', handler, { interact: true }));
          },
        },
      ],
    );
    await runtime.ready;
    void runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const record = runtime.capture();

    // Restoring over the parked interaction aborts it; the handler must
    // clean up through its own onAbort registration.
    await runtime.restore(record);
    expect(events).toContain('cleanup');

    // The replayed interaction parks again; releasing it finishes the run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.status).toBe('finished');
  });

  it('keeps atomic command semantics when interact is not declared', async () => {
    const runtime = buildRuntime(
      compileWithInteraction('atomic-still', [
        { op: 'command', name: 'game.interact', args: QUIZ_ARGS },
        { op: 'end' },
      ]),
      [
        {
          id: 'atomic',
          setup(context) {
            context.track(
              context.commands.register('game.interact', () => {
                // An atomic checkpoint rejects captures while in flight.
                expect(() => runtime.capture()).toThrowError(
                  expect.objectContaining({ code: 'E_COMMAND_IN_FLIGHT' }),
                );
              }),
            );
          },
        },
      ],
    );
    await runtime.ready;
    await runtime.start();
    expect(runtime.status).toBe('finished');
  });
});
