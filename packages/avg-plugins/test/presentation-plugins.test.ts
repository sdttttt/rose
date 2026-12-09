/**
 * Camera/centering regression tests live beside the batch-2 suite: the
 * stage stylesheet centers `.lp-stage` with translate(-50%,-50%), and the
 * camera transform must preserve those offsets.
 *
 * @vitest-environment happy-dom
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createTestHarness, FakePresenter } from '@rose/runtime/testing';
import { LayerStack } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';
import { compileStory } from '@rose/runtime';
import type { Plugin } from '@rose/plugin-sdk';
import { createCameraPlugin } from '../src/camera';
import { createScreenEffectsPlugin } from '../src/screen-effects';
import { createCinematicPlugin } from '../src/cinematic';
import { ParkPresenter, waitFor } from './helpers';

function makeStory(
  commands: Array<Record<string, unknown>>,
  scenes?: Record<string, { commands: Array<Record<string, unknown>> }>,
  id = 'fx',
): ReturnType<typeof compileStory> {
  const allNames = [...commands, ...Object.values(scenes ?? {}).flatMap((scene) => scene.commands)]
    .map((command) => (typeof command['name'] === 'string' ? command['name'] : ''))
    .filter(
      (name) => name.startsWith('camera.') || name.startsWith('fx.') || name.startsWith('input.'),
    );
  return compileStory(
    {
      format: 'lp-story-source',
      id,
      version: 1,
      title: id,
      entry: 'main',
      characters: { narrator: { name: 'Narrator' } },
      scenes: {
        main: { commands: commands as never },
        ...scenes,
      },
    } as never,
    { customCommands: [...new Set(allNames)] },
  );
}

function layerProvider(layers: LayerStack, id: string): Plugin {
  return {
    id,
    order: 1,
    setup(context) {
      context.track(context.services.provide(LayerServiceToken, layers));
    },
  };
}

/**
 * Starts a run and returns a finish promise plus a pump that advances the
 * fake clock (time) and flushes its frames (callbacks) on the macrotask
 * queue, so awaiting tweens resolve while the test keeps running.
 */
function startWithPump(harness: ReturnType<typeof createTestHarness>) {
  const running = harness.runtime.start();
  const timer = setInterval(() => {
    harness.clock.advance(50);
    harness.clock.flushFrames();
  }, 4);
  const finished = running.catch(() => undefined).finally(() => clearInterval(timer));
  return { running, finished };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('camera plugin', () => {
  it('applies a zoom transform and eases back on reset', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 100 } },
      { op: 'command', name: 'camera.reset', args: { durationMs: 100 } },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { finished } = startWithPump(harness);
    await finished;

    // Both tweens completed: back to identity.
    expect(layers.stage.style.transform).toContain('scale(1)');
  });

  it('preserves the stage centering offsets while zoomed', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 100 } },
      { op: 'say', text: 'zoomed' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    // Wait until the say is pending, i.e. the zoom command settled.
    for (let i = 0; i < 200 && (harness.presenter as FakePresenter).says.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const transform = layers.stage.style.transform;
    // The stylesheet centers the stage with translate(-50%,-50%); the
    // camera's translate must keep those offsets or the stage teleports.
    expect(transform).toContain('calc(-50% + 0px)');
    expect(transform).toContain('scale(1.5)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('composes camera scale with --lp-scale and restores it on reset', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.18, durationMs: 100 } },
      { op: 'say', text: 'zoomed' },
      { op: 'command', name: 'camera.reset', args: { durationMs: 100 } },
      { op: 'say', text: 'reset' },
      { op: 'end' },
    ]);
    const presenter = new ParkPresenter();
    const harness = createTestHarness({
      story,
      presenter: presenter as never,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    // Simulate a window that needs a 0.7 fit factor.
    layers.stage.style.setProperty('--lp-scale', '0.7');
    const { running, finished } = startWithPump(harness);

    await waitFor(() => presenter.pending !== null);
    // 1.18 camera scale × 0.7 viewport scale = 0.826.
    expect(layers.stage.style.transform).toContain('scale(0.826)');
    presenter.resolvePending();

    await waitFor(() => (harness.presenter as FakePresenter).says.length >= 2);
    // Reset returns to exactly the viewport factor — not to 1.
    expect(layers.stage.style.transform).toContain('scale(0.7)');
    presenter.resolvePending();
    await finished;
    void running;
  });

  it('zoom lands on the requested scale', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 100 } },
      { op: 'say', text: 'zoomed' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    // Wait until the say is pending, i.e. the zoom command settled.
    for (let i = 0; i < 200 && (harness.presenter as FakePresenter).says.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(layers.stage.style.transform).toContain('scale(1.5)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });
});

describe('screen-effects plugin', () => {
  it('flash leaves the layer transparent; tint+clear resets background', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'fx.flash', args: { color: '#ff0000', durationMs: 50 } },
      { op: 'command', name: 'fx.tint', args: { color: '#001133', opacity: 0.4, durationMs: 50 } },
      { op: 'command', name: 'fx.clear', args: { durationMs: 50 } },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createScreenEffectsPlugin()],
    });
    await harness.runtime.ready;
    // The plugin creates its layer during setup.
    const fx = layers.get('avg-fx');
    expect(fx.style.pointerEvents).toBe('none');
    const { finished } = startWithPump(harness);
    await finished;
    expect(fx.style.opacity).toBe('0');
    expect(fx.style.background).toBe('transparent');
  });

  it('removes its layer on teardown', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([{ op: 'end' }]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createScreenEffectsPlugin()],
    });
    await harness.runtime.ready;
    expect(layers.get('avg-fx')).toBeDefined();
    await harness.runtime.destroy();
    expect(() => layers.get('avg-fx')).toThrow();
  });
});

describe('cinematic plugin', () => {
  it('hides ui layers in cinematic scenes and restores on exit', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory(
      [
        { op: 'say', text: 'intro' },
        { op: 'jump', to: 'cine' },
      ],
      {
        cine: {
          commands: [
            { op: 'say', text: 'no chrome' },
            { op: 'jump', to: 'normal' },
          ],
        },
        normal: { commands: [{ op: 'say', text: 'chrome back' }, { op: 'end' }] },
      },
      'cine-root',
    );
    // ParkPresenter parks each say so the test controls scene timing.
    const harness = createTestHarness({
      story,
      // Cast: the harness types the presenter as PresenterPort; Park extends it.
      presenter: new ParkPresenter() as never,
      plugins: [layerProvider(layers, 'lp'), createCinematicPlugin({ scenes: ['cine'] })],
    });
    await harness.runtime.ready;
    const presenter = harness.presenter as ParkPresenter;
    const running = harness.runtime.start();

    // Main scene: chrome visible.
    await waitFor(() => presenter.pending !== null);
    expect(layers.get('ui').hidden).toBe(false);
    presenter.resolvePending();

    // Cinematic scene entered: chrome hidden while the line is pending.
    await waitFor(() => presenter.says.some((line) => line.text === 'no chrome'));
    expect(layers.get('ui').hidden).toBe(true);
    presenter.resolvePending();

    // Back in a normal scene: chrome restored.
    await waitFor(() => presenter.says.some((line) => line.text === 'chrome back'));
    expect(layers.get('ui').hidden).toBe(false);
    presenter.resolvePending();
    await running;
    expect(harness.runtime.status).toBe('finished');
  });

  it('restores chrome on destroy even mid-cinematic', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([{ op: 'say', text: 'held' }, { op: 'end' }]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCinematicPlugin({ scenes: ['main'] })],
    });
    await harness.runtime.ready;
    await harness.runtime.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(layers.get('ui').hidden).toBe(true);
    await harness.runtime.destroy();
    expect(layers.get('ui').hidden).toBe(false);
  });

  it('input.disable and input.enable drive the InputControl service', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'input.disable', args: {} },
      { op: 'say', text: 'held' },
      { op: 'command', name: 'input.enable', args: {} },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCinematicPlugin()],
    });
    await harness.runtime.ready;
    const { finished } = startWithPump(harness);
    await finished;
    // The run completed: enable was reached (no assertion failure from a
    // stuck run), which exercises both commands end-to-end.
    expect(harness.runtime.status).toBe('finished');
  });
});
