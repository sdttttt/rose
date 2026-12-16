/**
 * Plugin stage slices: `collectStageState` / `applyStageState`.
 *
 * A plugin's semantic visual state rides inside `StageSnapshot.pluginStage`
 * (keyed by plugin id), is captured with the save, and is applied after the
 * stage snapshot and plugin data on restore — before `load:after`, so
 * `story:start` reset handlers (which must gate on the restore flag) fire
 * afterwards.
 */

import { describe, expect, it } from 'vitest';
import type { Plugin } from '@rose/plugin-sdk';
import { createTestHarness } from '../src/testing';
import { makeStory } from './helpers';

function recordingLogger(): {
  logger: import('@rose/plugin-sdk').Logger;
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

function slicePlugin(
  id: string,
  slice: unknown,
  hooks: {
    apply?: (data: unknown, instant: boolean) => void | Promise<void>;
    collectThrows?: boolean;
    applyThrows?: boolean;
  } = {},
): Plugin {
  return {
    id,
    setup() {},
    collectStageState() {
      if (hooks.collectThrows) throw new Error(`collect failed: ${id}`);
      return slice as never;
    },
    applyStageState(data, options) {
      hooks.apply?.(data, options.instant);
      if (hooks.applyThrows) throw new Error(`apply failed: ${id}`);
    },
  };
}

describe('plugin stage slices', () => {
  it('captures slices into the stage snapshot', async () => {
    const harness = createTestHarness({
      story: makeStory('slices-capture', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
      plugins: [slicePlugin('p1', { v: 1, scale: 1.5 }), slicePlugin('p2', { tint: 'red' })],
    });
    await harness.runtime.start();
    const record = harness.runtime.capture();
    expect(record.stage.pluginStage).toEqual({
      p1: { v: 1, scale: 1.5 },
      p2: { tint: 'red' },
    });
  });

  it('omits the slice key when no plugin contributes', async () => {
    const harness = createTestHarness({
      story: makeStory('slices-empty', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
      plugins: [slicePlugin('none', undefined)],
    });
    await harness.runtime.start();
    expect('pluginStage' in harness.runtime.capture().stage).toBe(false);
  });

  it('logs and skips a failing collect while keeping the other slices', async () => {
    const { logger, errors } = recordingLogger();
    const harness = createTestHarness({
      story: makeStory('slices-collect-error', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
      plugins: [slicePlugin('bad', {}, { collectThrows: true }), slicePlugin('good', { ok: 1 })],
      logger,
    });
    await harness.runtime.start();
    const record = harness.runtime.capture();
    expect(record.stage.pluginStage).toEqual({ good: { ok: 1 } });
    expect(errors.some((entry) => String(entry[0]).includes('collectStageState failed: bad'))).toBe(
      true,
    );
  });

  it('applies slices on restore in setup order with instant', async () => {
    const applied: string[] = [];
    const harness = createTestHarness({
      story: makeStory('slices-apply', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
      plugins: [
        slicePlugin('a', { n: 1 }, { apply: (_data, instant) => applied.push(`a:${instant}`) }),
        slicePlugin('b', { n: 2 }, { apply: (_data, instant) => applied.push(`b:${instant}`) }),
      ],
    });
    await harness.runtime.start();
    const record = harness.runtime.capture();
    await harness.runtime.restore(record);
    expect(applied).toEqual(['a:true', 'b:true']);
    // The slice data reaches the plugin that owns it.
    expect(record.stage.pluginStage).toEqual({ a: { n: 1 }, b: { n: 2 } });
  });

  it('logs apply errors and keeps applying the remaining slices', async () => {
    const { logger, errors } = recordingLogger();
    const applied: string[] = [];
    const harness = createTestHarness({
      story: makeStory('slices-apply-error', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
      plugins: [
        slicePlugin('bad', {}, { applyThrows: true }),
        slicePlugin('good', {}, { apply: () => applied.push('good') }),
      ],
      logger,
    });
    await harness.runtime.start();
    await harness.runtime.restore(harness.runtime.capture());
    expect(applied).toEqual(['good']);
    expect(errors.some((entry) => String(entry[0]).includes('applyStageState failed: bad'))).toBe(
      true,
    );
  });

  it('ignores slices whose plugin is not loaded', async () => {
    const source = makeStory('slices-missing', [{ op: 'say', text: 'hi' }, { op: 'end' }]);
    const first = createTestHarness({
      story: source,
      plugins: [slicePlugin('ghost', { lost: true })],
    });
    await first.runtime.start();
    const record = first.runtime.capture();
    expect(record.stage.pluginStage).toEqual({ ghost: { lost: true } });

    const second = createTestHarness({ story: source, plugins: [] });
    await second.runtime.ready;
    // No plugin owns the slice; the restore must not throw or apply anything.
    await second.runtime.restore(record);
    expect(second.runtime.status).toBe('finished');
  });
});
