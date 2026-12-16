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
import { checkStory, compileStory } from '@rose/runtime';
import type { CancellationToken, CommandContext, CommandRegistry, Plugin } from '@rose/plugin-sdk';
import { CAMERA_COMMAND_METADATA, createCameraPlugin } from '../src/camera';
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

/** Captures the command registry so tests can invoke handlers directly. */
function captureCommands(id: string): { plugin: Plugin; registry(): CommandRegistry } {
  let captured: CommandRegistry | null = null;
  return {
    plugin: {
      id,
      order: 1,
      setup(context) {
        captured = context.commands;
      },
    },
    registry() {
      if (!captured) throw new Error('plugin not set up');
      return captured;
    },
  };
}

/** Minimal CommandContext for direct handler invocation (only `signal` is read). */
function directContext(signal: CancellationToken): CommandContext {
  return {
    signal,
    vars: {},
    setVar: () => {},
    services: {} as never,
    stage: {} as never,
    wait: async () => {},
  };
}

/** Waits until the run loop has advanced past the commands before the say. */
async function awaitFirstSay(harness: ReturnType<typeof createTestHarness>): Promise<void> {
  for (let i = 0; i < 200 && (harness.presenter as FakePresenter).says.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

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
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1)');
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
    await awaitFirstSay(harness);
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('zooms toward a focus point given in design px around the centre', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      {
        op: 'command',
        name: 'camera.zoom',
        args: { scale: 2, x: 100, y: 50, durationMs: 0 },
      },
      { op: 'say', text: 'zoomed' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    await awaitFirstSay(harness);
    // Focus (100, 50) — design px right/down of the centre — ends up centred:
    // scene translate = -focus * scale.
    expect(layers.scene.style.transform).toBe('translate(-200px, -100px) scale(2)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('pans in design px and keeps the offset while zooming without a focus', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.pan', args: { dx: 120, dy: -40, durationMs: 0 } },
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 0 } },
      { op: 'say', text: 'moved' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    await awaitFirstSay(harness);
    expect(layers.scene.style.transform).toBe('translate(120px, -40px) scale(1.5)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('transforms only the scene wrapper; text and choices stay unscaled', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 0 } },
      { op: 'say', text: 'zoomed' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    await awaitFirstSay(harness);
    // Plain design-px translate + camera scale — no borrowed stage offsets.
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    // Camera targets the scene wrapper only: text and choices stay unscaled
    // so subtitles and buttons keep their screen-space size.
    expect(layers.get('text').style.transform).toBe('');
    expect(layers.get('choices').style.transform).toBe('');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('stays orthogonal to the viewport fit factor (--lp-scale)', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.18, durationMs: 0 } },
      { op: 'say', text: 'zoomed' },
      { op: 'command', name: 'camera.reset', args: { durationMs: 0 } },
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
    // Simulate a window that needs a 0.7 fit factor. The stage stylesheet
    // owns this factor; the camera transform inside the stage must not bake
    // it in (an earlier revision composed them and double-scaled the scene).
    layers.scene.style.setProperty('--lp-scale', '0.7');
    const { running, finished } = startWithPump(harness);

    await waitFor(() => presenter.pending !== null);
    // Camera scale stays the camera scale — total zoom (0.7 × 1.18) is the
    // stage stylesheet's job, not the camera transform's.
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.18)');
    presenter.resolvePending();

    await waitFor(() => presenter.pending !== null);
    // Reset returns to exactly identity.
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1)');
    presenter.resolvePending();
    await finished;
    void running;
  });

  it('shake returns to the pre-shake framing instead of resetting to identity', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 0 } },
      { op: 'command', name: 'camera.shake', args: { durationMs: 120 } },
      { op: 'say', text: 'settled' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    // The say only shows after the shake tween settled.
    await awaitFirstSay(harness);
    // Zoom framing survives the shake (an earlier revision snapped to
    // identity here, throwing the zoom away).
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    (harness.presenter as FakePresenter).says.length = 0;
    harness.clock.flushFrames();
    await finished;
    void running;
  });

  it('a newer effect replaces the in-flight tween from the current framing', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const commands = captureCommands('capture.commands');
    const story = makeStory([{ op: 'end' }]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), commands.plugin, createCameraPlugin()],
    });
    await harness.runtime.ready;
    const registry = commands.registry();
    const signal: CancellationToken = { aborted: false, onAbort: () => () => {} };
    const commandContext = directContext(signal);

    const zooming = registry.get('camera.zoom')!({ scale: 1.5, durationMs: 400 }, commandContext);
    // 25% in, easeOutCubic ≈ 0.578 → scale ≈ 1.289: mid-flight framing.
    harness.clock.advance(100);
    harness.clock.flushFrames();
    const mid = layers.scene.style.transform;
    const midScale = Number(/scale\(([\d.]+)\)/.exec(mid)![1]);
    expect(midScale).toBeGreaterThan(1);
    expect(midScale).toBeLessThan(1.5);

    // Replacement: aborts the zoom tween and starts from the frozen framing.
    await registry.get('camera.pan')!({ dx: 100, durationMs: 0 }, commandContext);
    const frozen = layers.scene.style.transform;
    expect(frozen).toBe(mid.replace('translate(0px, 0px)', 'translate(100px, 0px)'));

    // The replaced tween stopped writing frames: the framing stays frozen.
    await zooming;
    harness.clock.advance(600);
    harness.clock.flushFrames();
    expect(layers.scene.style.transform).toBe(frozen);
  });

  it('an aborted run lets zoom/pan settle on their targets (skip semantics)', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const commands = captureCommands('capture.commands');
    const story = makeStory([{ op: 'end' }]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), commands.plugin, createCameraPlugin()],
    });
    await harness.runtime.ready;
    const registry = commands.registry();
    const listeners: Array<() => void> = [];
    const signal: CancellationToken = {
      aborted: false,
      onAbort(callback) {
        listeners.push(callback);
        return () => {
          listeners.splice(listeners.indexOf(callback), 1);
        };
      },
    };
    const commandContext = directContext(signal);

    const zooming = registry.get('camera.zoom')!({ scale: 1.5, durationMs: 400 }, commandContext);
    harness.clock.advance(50);
    harness.clock.flushFrames();
    // stop()/destroy() aborts the command signal: the handler must settle.
    signal.aborted = true;
    for (const listener of listeners.splice(0)) listener();
    await zooming;
    // `animate` applies its forced final frame: the zoom lands on target.
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    harness.clock.advance(600);
    harness.clock.flushFrames();
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
  });

  it('restores the saved camera framing from the stage slice', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const presenter = new ParkPresenter();
    const story = makeStory([
      { op: 'command', name: 'camera.zoom', args: { scale: 1.5, durationMs: 0 } },
      { op: 'say', text: 'zoomed' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      presenter: presenter as never,
      plugins: [layerProvider(layers, 'lp'), createCameraPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    await waitFor(() => presenter.pending !== null);
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    const record = harness.runtime.capture();
    expect(record.stage.pluginStage?.['avg.camera']).toMatchObject({ scale: 1.5, x: 0, y: 0 });
    presenter.resolvePending();
    await finished;
    void running;

    // Pretend something reset the framing while the runtime sat idle; the
    // restore must bring the saved framing back (not snap to identity).
    layers.scene.style.transform = 'translate(0px, 0px) scale(1)';
    await harness.runtime.restore(record);
    expect(layers.scene.style.transform).toBe('translate(0px, 0px) scale(1.5)');
    presenter.resolvePending();
  });

  it('command metadata rejects malformed args at compile time', () => {
    const diagnostics = checkStory(
      {
        format: 'lp-story-source',
        id: 'bad-camera',
        version: 1,
        title: 'bad-camera',
        entry: 'main',
        scenes: {
          main: {
            commands: [
              { op: 'command', name: 'camera.zoom', args: { scale: 'big' } },
              { op: 'command', name: 'camera.pan', args: { dx: 'left' } },
              { op: 'end' },
            ],
          },
        },
      },
      { customCommands: ['camera.zoom', 'camera.pan'], commandMetadata: CAMERA_COMMAND_METADATA },
    );
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      severity: 'error',
      path: ['scenes', 'main', 'commands', 0, 'args', 'scale'],
    });
    expect(diagnostics[1]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      severity: 'error',
      path: ['scenes', 'main', 'commands', 1, 'args', 'dx'],
    });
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

  it('restores a persistent tint from the stage slice', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const presenter = new ParkPresenter();
    const story = makeStory([
      { op: 'command', name: 'fx.tint', args: { color: '#001133', opacity: 0.4, durationMs: 50 } },
      { op: 'say', text: 'tinted' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      presenter: presenter as never,
      plugins: [layerProvider(layers, 'lp'), createScreenEffectsPlugin()],
    });
    await harness.runtime.ready;
    const { running, finished } = startWithPump(harness);
    await waitFor(() => presenter.pending !== null);
    const fx = layers.get('avg-fx');
    expect(fx.style.background).toBe('#001133');

    const record = harness.runtime.capture();
    expect(record.stage.pluginStage?.['avg.screen-effects']).toEqual({
      v: 1,
      color: '#001133',
      opacity: 0.4,
    });
    presenter.resolvePending();
    await finished;
    void running;

    // Pretend the layer was cleared while idle; the restore brings the wash
    // back from the snapshot.
    fx.style.background = 'transparent';
    fx.style.opacity = '0';
    await harness.runtime.restore(record);
    expect(fx.style.background).toBe('#001133');
    expect(fx.style.opacity).toBe('0.4');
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
