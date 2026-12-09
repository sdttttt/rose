import { afterEach, describe, expect, it } from 'vitest';
import { LayerStack } from '@rose/presentation-core';
import { DomStage } from '@rose/presentation-dom';
import type { StageSnapshot } from '@rose/plugin-sdk';
import {
  createGlStage,
  createStageRoot,
  GL_ASSETS,
  IMAGE_3_4,
  IMAGE_4_3,
  pump,
  settle,
  TestClock,
  TestEnv,
} from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

function snap(stage: { capture(): StageSnapshot }): string {
  return JSON.stringify(stage.capture());
}

describe('GlStage snapshots', () => {
  it('capture is purely semantic and detached from internal state', () => {
    const { stage } = createGlStage();
    const snapshot = stage.capture();
    snapshot.characters.hack = { assetId: 'mutated', at: 'left' };
    snapshot.background = { assetId: 'mutated' };
    expect(stage.capture()).toEqual({ background: null, characters: {} });
    stage.dispose();
  });

  it('apply restores terminal states, clears ghosts, and releases old textures', async () => {
    const { stage, mock, clock, loader } = createGlStage();

    // Build prior state: bg1 + character + a fading ghost + a covered fade.
    const bg = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await bg;
    const shown = stage.showCharacter('hero', 'alice', { transition: { type: 'none' } });
    loader.resolve('fake://alice', IMAGE_4_3);
    await shown;
    pump(clock);
    void stage.hideCharacter('hero', { durationMs: 100 });
    await stage.fade('cover', { durationMs: 0 });

    const snapshot: StageSnapshot = {
      background: { assetId: 'bg2' },
      characters: { hero: { assetId: 'bob', at: 'left' } },
    };
    const done = stage.apply(snapshot);
    loader.resolve('fake://bg2', IMAGE_4_3);
    await settle();
    loader.resolve('fake://bob', IMAGE_3_4);
    await done;
    pump(clock);

    expect(stage.capture()).toEqual(snapshot);
    // The ghost was cleared; its animation must not resurrect anything.
    clock.advance(100);
    pump(clock);
    expect(stage.capture()).toEqual(snapshot);
    // bg1 and alice textures were released; bob and bg2 are live.
    expect(mock.deletedTextures).toHaveLength(2);
    stage.dispose();
  });

  it('apply with a null background clears both slots', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const bg = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await bg;
    pump(clock);

    await stage.apply({ background: null, characters: {} });
    pump(clock);
    expect(stage.capture()).toEqual({ background: null, characters: {} });
    expect(mock.deletedTextures).toHaveLength(1);
    stage.dispose();
  });

  it('matches DomStage captures step for step', async () => {
    // DOM rig with identical fakes.
    const domClock = new TestClock();
    const domEnv = new TestEnv();
    const { root, stage } = createStageRoot();
    const domLayers = new LayerStack(root, stage);
    const dom = new DomStage({
      layers: domLayers,
      clock: domClock,
      env: domEnv,
      assets: GL_ASSETS,
    });

    const rig = createGlStage();
    const { stage: gl, clock: glClock, loader } = rig;

    expect(snap(gl)).toBe(snap(dom));

    // Instant background.
    await dom.background('bg1', { type: 'none' });
    const glBg = gl.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await glBg;
    expect(snap(gl)).toBe(snap(dom));

    // Animated show with full options.
    const domShow = dom.showCharacter('hero', 'alice', {
      at: 'left',
      scale: 1.2,
      flip: true,
      z: 2,
    });
    const glShow = gl.showCharacter('hero', 'alice', {
      at: 'left',
      scale: 1.2,
      flip: true,
      z: 2,
    });
    loader.resolve('fake://alice', IMAGE_4_3);
    await settle();
    domClock.advance(420);
    glClock.advance(420);
    domClock.flushFrames();
    pump(glClock);
    await Promise.all([domShow, glShow]);
    pump(glClock);
    domClock.flushFrames();
    expect(snap(gl)).toBe(snap(dom));

    // Cross-fading background.
    const domFadeBg = dom.background('bg2', { durationMs: 50 });
    const glFadeBg = gl.background('bg2', { durationMs: 50 });
    loader.resolve('fake://bg2', IMAGE_4_3);
    await settle();
    domClock.advance(50);
    glClock.advance(50);
    domClock.flushFrames();
    domClock.flushFrames();
    pump(glClock);
    await Promise.all([domFadeBg, glFadeBg]);
    expect(snap(gl)).toBe(snap(dom));

    // Slot replacement.
    const domReplace = dom.showCharacter('hero', 'bob', { at: 'right', z: 1 });
    const glReplace = gl.showCharacter('hero', 'bob', { at: 'right', z: 1 });
    loader.resolve('fake://bob', IMAGE_3_4);
    await settle();
    domClock.advance(420);
    glClock.advance(420);
    domClock.flushFrames();
    pump(glClock);
    await Promise.all([domReplace, glReplace]);
    pump(glClock);
    expect(snap(gl)).toBe(snap(dom));

    // Fade-out hide.
    const domHide = dom.hideCharacter('hero', { durationMs: 30 });
    const glHide = gl.hideCharacter('hero', { durationMs: 30 });
    domClock.advance(30);
    glClock.advance(30);
    domClock.flushFrames();
    domClock.flushFrames();
    pump(glClock);
    await Promise.all([domHide, glHide]);
    expect(snap(gl)).toBe(snap(dom));

    // Full-screen fade.
    const domCover = dom.fade('cover', { durationMs: 20 });
    const glCover = gl.fade('cover', { durationMs: 20 });
    domClock.advance(20);
    glClock.advance(20);
    domClock.flushFrames();
    domClock.flushFrames();
    pump(glClock);
    await Promise.all([domCover, glCover]);
    expect(snap(gl)).toBe(snap(dom));

    // Restore from the DOM capture: same record into both stages.
    const record = JSON.parse(JSON.stringify(dom.capture())) as StageSnapshot;
    const domApply = dom.apply(record);
    const glApply = gl.apply(record);
    loader.resolve('fake://bg2', IMAGE_4_3);
    await Promise.all([domApply, glApply]);
    pump(glClock);
    domClock.flushFrames();
    expect(snap(gl)).toBe(snap(dom));
    expect(gl.capture()).toEqual(record);
  });
});
