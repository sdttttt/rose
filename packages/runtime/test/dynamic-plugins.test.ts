/**
 * Runtime-level dynamic plugin management.
 *
 * `installPlugin` / `uninstallPlugin` run through the lifecycle queue like
 * start/restore/stop, so they never interleave with a lifecycle transition.
 * The uninstall refuses while an atomic plugin command is in flight: the
 * in-flight handler may belong to the plugin being removed.
 */

import { describe, expect, it } from 'vitest';
import type { Plugin } from '@rose/plugin-sdk';
import { createServiceToken } from '@rose/plugin-sdk';
import { createTestHarness } from '../src/testing';
import { compileStory } from '../src/script/compile';
import { makeStory, waitFor } from './helpers';

describe('runtime dynamic plugins', () => {
  it('installs and uninstalls through the runtime facade', async () => {
    const token = createServiceToken<string>('runtime-dyn');
    const events: string[] = [];
    const harness = createTestHarness({
      story: makeStory('dyn-idle', [{ op: 'say', text: 'hi' }, { op: 'end' }]),
    });
    harness.runtime.on('plugin:installed', (payload) =>
      events.push(`installed:${(payload as { id: string }).id}`),
    );
    harness.runtime.on('plugin:uninstalled', (payload) =>
      events.push(`uninstalled:${(payload as { id: string }).id}`),
    );

    const installed = await harness.runtime.installPlugin({
      id: 'runtime-mod',
      setup(context) {
        context.services.provide(token, 'value');
      },
    });
    expect(installed).toEqual({ ok: true, id: 'runtime-mod' });
    expect(harness.runtime.services.tryGet(token)).toBe('value');

    const uninstalled = await harness.runtime.uninstallPlugin('runtime-mod');
    expect(uninstalled).toEqual({ ok: true, id: 'runtime-mod', cascaded: [] });
    expect(events).toEqual(['installed:runtime-mod', 'uninstalled:runtime-mod']);
    expect(harness.runtime.services.tryGet(token)).toBeUndefined();
  });

  it('refuses uninstall while an atomic command is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let handlerStarted = false;
    const mod: Plugin = {
      id: 'blocking-mod',
      setup(context) {
        context.commands.register('wait.gate', async () => {
          handlerStarted = true;
          await gate;
        });
      },
    };
    // The command is registered at runtime (not compile time), so the story
    // must compile with unknown commands allowed.
    const compiled = compileStory(
      makeStory('dyn-gate', [{ op: 'command', name: 'wait.gate' }, { op: 'end' }]),
      { allowUnknownCommands: true },
    );
    const harness = createTestHarness({ story: compiled, plugins: [mod] });
    const running = harness.runtime.start();
    await waitFor(() => handlerStarted);

    const refused = await harness.runtime.uninstallPlugin('blocking-mod');
    expect(refused).toEqual({ ok: false, reason: 'command-in-flight', id: 'blocking-mod' });

    release();
    await running;
    const done = await harness.runtime.uninstallPlugin('blocking-mod');
    expect(done).toEqual({ ok: true, id: 'blocking-mod', cascaded: [] });
  });

  it('keeps a mod usable across runs and saves', async () => {
    const token = createServiceToken<{ note: string }>('runtime-save');
    const harness = createTestHarness({
      story: makeStory('dyn-runs', [{ op: 'say', text: 'one' }, { op: 'end' }]),
    });
    await harness.runtime.installPlugin({
      id: 'saving-mod',
      setup(context) {
        context.services.provide(token, { note: 'v1' });
      },
      collectSaveData: () => ({ v: 1 }),
    });
    await harness.runtime.start();
    // The history built-in also contributes plugin data; check by id.
    expect(harness.runtime.capture().pluginData?.['saving-mod']).toEqual({ v: 1 });
    await harness.runtime.stop();

    // After uninstall, the plugin stops contributing to new saves.
    await harness.runtime.uninstallPlugin('saving-mod');
    await harness.runtime.start();
    expect(harness.runtime.capture().pluginData?.['saving-mod']).toBeUndefined();
    await harness.runtime.stop();
  });
});
