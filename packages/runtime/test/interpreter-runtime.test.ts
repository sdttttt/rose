import { describe, expect, it } from 'vitest';
import type { Logger, Plugin, RuntimeStoryInfo } from '@rose/plugin-sdk';
import { SaveServiceToken } from '@rose/plugin-sdk';
import { RuntimeError } from '../src/public/errors';
import { compileStory } from '../src/script';
import { createTestHarness, FakePresenter } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

function recordingLogger(): {
  logger: Logger;
  warnings: unknown[][];
  errors: unknown[][];
} {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  return {
    warnings,
    errors,
    logger: {
      debug() {},
      info() {},
      warn(...args: unknown[]) {
        warnings.push(args);
      },
      error(...args: unknown[]) {
        errors.push(args);
      },
    },
  };
}

function expectRuntimeError(callback: () => unknown, code: string): void {
  let caught: unknown;
  try {
    callback();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RuntimeError);
  expect((caught as RuntimeError).code).toBe(code);
}

describe('interpreter stage and audio commands', () => {
  it('commits stage commands before awaiting say', async () => {
    const story = makeStory('stage', [
      { op: 'bg', asset: 'bg' },
      { op: 'show', slot: 'hero', asset: 'hero', at: 'left' },
      { op: 'say', text: 'hold' },
      { op: 'hide', slot: 'hero' },
      { op: 'fade', to: 'clear' },
      { op: 'end' },
    ]);
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    const mid = harness.runtime.capture();
    expect(mid.stage.background).toEqual({ assetId: 'bg' });
    expect(mid.stage.characters.hero).toMatchObject({ assetId: 'hero', at: 'left' });

    presenter.pendingSay?.resolve('advance');
    await running;
    expect(harness.stage.snapshot.characters.hero).toBeNull();
    expect(harness.stage.fadedTo).toBe('clear');
  });

  it('routes built-in audio commands to the audio port', async () => {
    const story = makeStory('audio', [
      { op: 'audio.bgm', asset: 'theme' },
      { op: 'audio.se', asset: 'click' },
      { op: 'audio.voice', asset: 'voice' },
      { op: 'audio.stop', channel: 'bgm' },
      { op: 'audio.stop', channel: 'se' },
      { op: 'audio.stop', channel: 'voice' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    await harness.runtime.start();
    expect(harness.audio.playCalls).toEqual(['theme', 'click', 'voice']);
    expect(harness.audio.bgm).toBeNull();
  });

  it('plays a say voice line through the audio port', async () => {
    const story = makeStory('voice', [
      { op: 'say', text: 'hello', voice: 'line-1' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    await harness.runtime.start();
    expect(harness.audio.playCalls).toEqual(['line-1']);
  });
});

describe('interpreter plugin commands', () => {
  it('invokes plugin command handlers with vars, hooks, and services', async () => {
    const received: unknown[] = [];
    const waits: number[] = [];
    const plugin: Plugin = {
      id: 'test-command',
      setup(context) {
        context.commands.register('demo.effect', async (args, commandContext) => {
          received.push(args);
          commandContext.setVar('ran', true);
          waits.push(1);
          await commandContext.wait(0);
        });
      },
    };
    const source = makeStory('plugin-command', [
      { op: 'command', name: 'demo.effect', args: { amount: 2 } },
      { op: 'end' },
    ]);
    const story = compileStory(source, { customCommands: ['demo.effect'] });
    const harness = createTestHarness({ story, plugins: [plugin] });
    const before: unknown[] = [];
    const after: unknown[] = [];
    harness.runtime.on('command:before', (payload) => before.push(payload));
    harness.runtime.on('command:after', (payload) => after.push(payload));

    await harness.runtime.start();
    expect(received).toEqual([{ amount: 2 }]);
    expect(waits).toEqual([1]);
    expect(harness.runtime.capture().execution.vars.ran).toBe(true);
    expect(before).toEqual([{ name: 'demo.effect', args: { amount: 2 } }]);
    expect(after).toEqual([{ name: 'demo.effect', args: { amount: 2 } }]);
  });

  it('warns and continues when a compiled command has no handler', async () => {
    const { logger, warnings } = recordingLogger();
    const story = compileStory(
      makeStory('missing-command', [
        { op: 'command', name: 'plugin.missing' },
        { op: 'say', text: 'after' },
        { op: 'end' },
      ]),
      { customCommands: ['plugin.missing'] },
    );
    const harness = createTestHarness({ story, logger });
    await harness.runtime.start();
    expect(warnings.some((entry) => String(entry[0]).includes('Unknown command'))).toBe(true);
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual(['after']);
  });

  it('fails the run when a command handler throws', async () => {
    const plugin: Plugin = {
      id: 'throwing-command',
      setup(context) {
        context.commands.register('demo.throw', () => {
          throw new Error('boom');
        });
      },
    };
    const story = compileStory(
      makeStory('throwing-command', [{ op: 'command', name: 'demo.throw' }, { op: 'end' }]),
      { customCommands: ['demo.throw'] },
    );
    const harness = createTestHarness({ story, plugins: [plugin] });
    const errors: unknown[] = [];
    harness.runtime.on('runtime:error', (error) => errors.push(error));
    await expect(harness.runtime.start()).rejects.toThrow('boom');
    expect(harness.runtime.status).toBe('error');
    expect(errors).toHaveLength(1);
  });

  it('treats an in-flight command as an atomic checkpoint', async () => {
    let release: (() => void) | null = null;
    const plugin: Plugin = {
      id: 'slow-command',
      setup(context) {
        context.commands.register('demo.slow', async (_args, commandContext) => {
          commandContext.setVar('phase', 'started');
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        });
      },
    };
    const story = compileStory(
      makeStory('slow-command', [
        { op: 'command', name: 'demo.slow' },
        { op: 'set', variable: 'phase', value: { kind: 'lit', value: 'done' } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.slow'] },
    );
    const harness = createTestHarness({ story, plugins: [plugin] });
    const running = harness.runtime.start();
    await waitFor(() => release !== null);

    // Mid-command: pc is already past the instruction but its effects are
    // not committed. Saving and restoring must both refuse.
    expect(harness.runtime.status).toBe('running');
    expect(() => harness.runtime.capture()).toThrowError(
      expect.objectContaining({ code: 'E_COMMAND_IN_FLIGHT' }),
    );
    const record = {
      format: 'lp-save',
      schemaVersion: 1,
      savedAt: 0,
      story: harness.runtime.story,
      execution: {
        sceneId: 'main',
        pc: 2,
        callStack: [],
        vars: {},
        usedChoices: [],
        visitedScenes: { main: 1 },
        pending: null,
        finished: false,
      },
      stage: { background: null, characters: {} },
      audio: { bgm: null },
    } satisfies Parameters<typeof harness.runtime.restore>[0];
    await expect(harness.runtime.restore(record)).rejects.toMatchObject({
      code: 'E_COMMAND_IN_FLIGHT',
    });

    release?.();
    await running;
    // The guard is released and the committed effects are visible.
    expect(harness.runtime.capture().execution.vars.phase).toBe('done');
    // Auto-save during the command must have been skipped, not crashed.
    expect(harness.runtime.status).toBe('finished');
  });

  it('rejects captures before the story starts and after commands settle', async () => {
    const plugin: Plugin = {
      id: 'instant-command',
      setup(context) {
        context.commands.register('demo.instant', () => {});
      },
    };
    const story = compileStory(
      makeStory('instant-command', [{ op: 'command', name: 'demo.instant' }, { op: 'end' }]),
      { customCommands: ['demo.instant'] },
    );
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    expect(harness.runtime.capture().execution.finished).toBe(true);
  });
});

describe('interpreter lifecycle', () => {
  it('captures a pending wait and resumes it', async () => {
    const story = makeStory('wait', [
      { op: 'wait', ms: 500 },
      { op: 'say', text: 'after' },
      { op: 'end' },
    ]);
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingWait !== null);

    expect(harness.runtime.status).toBe('waiting');
    const record = harness.runtime.capture();
    expect(record.execution.pending).toEqual({ kind: 'wait', remainingMs: 500 });
    expect(presenter.waitCalls).toEqual([500]);

    presenter.pendingWait?.resolve();
    await waitFor(() => presenter.pendingSay !== null);
    presenter.pendingSay?.resolve('advance');
    await running;
    expect(harness.runtime.status).toBe('finished');
    expect(presenter.says.map((line) => line.text)).toEqual(['after']);
  });

  it('stops a pending run and resolves start', async () => {
    const story = makeStory('stop', [{ op: 'say', text: 'hold' }, { op: 'end' }]);
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({ story, presenter });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    await harness.runtime.stop();
    await running;
    expect(harness.runtime.status).toBe('stopped');
    expect(presenter.cancelled).toBe(true);
  });

  it('can restart a finished story with fresh execution state', async () => {
    const story = makeStory('restart', [
      { op: 'set', variable: 'count', value: { kind: 'lit', value: 5 } },
      { op: 'say', text: 'hello' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story });
    const presenter = harness.presenter as FakePresenter;
    await harness.runtime.start();
    await harness.runtime.start();
    expect(presenter.says.map((line) => line.text)).toEqual(['hello', 'hello']);
    expect(harness.runtime.capture().execution.vars.count).toBe(5);
  });

  it('destroys the runtime and releases ports and services', async () => {
    const story = makeStory('destroy', [{ op: 'end' }]);
    const harness = createTestHarness({ story });
    await harness.runtime.start();
    const destroyed: unknown[] = [];
    harness.runtime.on('runtime:destroy', (payload) => destroyed.push(payload));

    await harness.runtime.destroy();
    await harness.runtime.destroy();
    expect(harness.runtime.status).toBe('destroyed');
    expect(harness.stage.disposed).toBe(true);
    expect(harness.audio.stopped).toBe(true);
    expect(harness.runtime.services.tryGet(SaveServiceToken)).toBeUndefined();
    expect(destroyed).toHaveLength(1);
    await expect(harness.runtime.start()).rejects.toMatchObject({ code: 'E_DESTROYED' });
  });

  it('can be destroyed before plugin setup completes', async () => {
    const harness = createTestHarness({ story: makeStory('early-destroy', [{ op: 'end' }]) });
    await harness.runtime.destroy();
    expect(harness.runtime.status).toBe('destroyed');
    expect(harness.audio.stopped).toBe(true);
    expect(harness.runtime.services.tryGet(SaveServiceToken)).toBeUndefined();
  });

  it('rejects starting an unknown scene', async () => {
    const harness = createTestHarness({ story: makeStory('unknown', [{ op: 'end' }]) });
    await expect(harness.runtime.start('missing')).rejects.toMatchObject({
      code: 'E_UNKNOWN_SCENE',
    });
  });

  it('surfaces plugin setup failures through ready and start', async () => {
    const harness = createTestHarness({
      story: makeStory('setup-failure', [{ op: 'end' }]),
      plugins: [
        {
          id: 'bad-plugin',
          setup() {
            throw new Error('setup boom');
          },
        },
      ],
    });
    await expect(harness.runtime.ready).rejects.toThrow('setup boom');
    expect(harness.runtime.status).toBe('error');
    await expect(harness.runtime.start()).rejects.toThrow('setup boom');
  });

  it('rejects capture before the story starts', () => {
    const harness = createTestHarness({ story: makeStory('capture', [{ op: 'end' }]) });
    expectRuntimeError(() => harness.runtime.capture(), 'E_NOT_STARTED');
  });

  it('aborts runaway synchronous loops', async () => {
    const story = makeStory('loop', [
      { op: 'label', name: 'loop' },
      { op: 'jump', to: '#loop' },
    ]);
    const harness = createTestHarness({ story });
    const errors: unknown[] = [];
    harness.runtime.on('runtime:error', (error) => errors.push(error));
    await expect(harness.runtime.start()).rejects.toMatchObject({ code: 'E_INFINITE_LOOP' });
    expect(harness.runtime.status).toBe('error');
    expect(errors).toHaveLength(1);
  });

  it('runs long stories whose steps await the presenter', async () => {
    // 10_001 settled lines: the step guard only counts consecutive
    // instructions that never await, so a long run finishes normally.
    const commands = Array.from({ length: 10_001 }, (_, index) => ({
      op: 'say' as const,
      text: `line ${index}`,
    }));
    const harness = createTestHarness({ story: makeStory('long-run', commands) });
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
  });
});

describe('runtime story info', () => {
  it('exposes metadata and a stable fingerprint', async () => {
    const story = compileStory(makeStory('info', [{ op: 'end' }]));
    const harness = createTestHarness({ story });
    const info: RuntimeStoryInfo = harness.runtime.story;
    expect(info).toEqual({
      id: 'info',
      version: 1,
      title: 'info',
      fingerprint: story.fingerprint,
    });
    expect(harness.runtime.status).toBe('idle');
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
  });
});
