import { afterEach, describe, expect, it } from 'vitest';
import {
  createCancellation,
  createGlStage,
  expectRect,
  IMAGE_4_3,
  lastFrameDraws,
  pump,
  settle,
} from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

describe('GlStage backgrounds', () => {
  it('starts with an empty capture', () => {
    const { stage } = createGlStage();
    expect(stage.capture()).toEqual({ background: null, characters: {} });
    stage.dispose();
  });

  it('places the canvas inside the scene wrapper below every layer', () => {
    const { stage, canvas, layers } = createGlStage();
    // Canvas lives in the scene wrapper, below the bg layer.
    expect(layers.scene.contains(canvas)).toBe(true);
    expect(Number(canvas.style.zIndex)).toBeLessThan(
      Number(layers.scene.querySelector('[data-layer="bg"]')?.style.zIndex ?? '10'),
    );
    expect(canvas.style.zIndex).toBe('5');
    expect(canvas.style.position).toBe('absolute');
    stage.dispose();
  });

  it('switches backgrounds instantly', async () => {
    const { stage, loader } = createGlStage();
    const done = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await done;
    expect(stage.capture().background).toEqual({ assetId: 'bg1' });
    stage.dispose();
  });

  it('cross-fades with two sprites and retires the outgoing texture', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const first = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await first;
    pump(clock);

    const done = stage.background('bg2', { durationMs: 100 });
    loader.resolve('fake://bg2', IMAGE_4_3);
    await settle();
    clock.advance(50);
    pump(clock);
    expect(lastFrameDraws(mock)).toBe(2);

    clock.advance(50);
    pump(clock);
    await done;
    pump(clock);
    expect(stage.capture().background).toEqual({ assetId: 'bg2' });
    expect(lastFrameDraws(mock)).toBe(1);
    // The white placeholder texture is createdTextures[0]; bg1 was retired.
    expect(mock.deletedTextures).toEqual([mock.createdTextures[1]]);
    stage.dispose();
  });

  it('a newer background supersedes an in-flight fade without leaks', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const first = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await first;
    pump(clock);

    const faded = stage.background('bg2', { durationMs: 100 });
    loader.resolve('fake://bg2', IMAGE_4_3);
    await settle();
    clock.advance(40);
    pump(clock);

    const superseded = stage.background('bg3', { durationMs: 100 });
    loader.resolve('fake://bg3', IMAGE_4_3);
    await settle();
    clock.advance(100);
    pump(clock);
    await Promise.all([faded, superseded]);
    pump(clock);

    expect(stage.capture().background).toEqual({ assetId: 'bg3' });
    expect(lastFrameDraws(mock)).toBe(1);
    // bg2 (released while pending) and bg1 (replaced in its slot) both freed.
    expect(mock.deletedTextures).toHaveLength(2);
    stage.dispose();
  });

  it('resolves early when the transition asks not to wait', async () => {
    const { stage, clock, loader } = createGlStage();
    const first = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await first;
    pump(clock);

    const fired = stage.background('bg2', { durationMs: 100, wait: false });
    loader.resolve('fake://bg2', IMAGE_4_3);
    await fired;
    expect(stage.capture().background).toEqual({ assetId: 'bg2' });
    // The cross-fade is still animating on the clock.
    expect(clock.pendingFrames).toBeGreaterThan(0);
    clock.advance(100);
    pump(clock);
    stage.dispose();
  });

  it('ignores repeated backgrounds with the same asset', async () => {
    const { stage, loader } = createGlStage();
    const first = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await first;
    await stage.background('bg1', { type: 'none' });
    expect(loader.urls).toEqual(['fake://bg1']);
    stage.dispose();
  });

  it('skips animations under reduced motion', async () => {
    const { stage, clock, loader, env } = createGlStage(true);
    const done = stage.background('bg1');
    loader.resolve('fake://bg1', IMAGE_4_3);
    await done;
    expect(stage.capture().background).toEqual({ assetId: 'bg1' });
    expect(clock.now()).toBe(0);
    expect(env.reducedMotion).toBe(true);
    stage.dispose();
  });

  it('applies the final frame when the token aborts mid-fade', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const first = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', IMAGE_4_3);
    await first;
    pump(clock);

    const cancellation = createCancellation();
    const done = stage.background('bg2', { durationMs: 100 }, cancellation.token);
    loader.resolve('fake://bg2', IMAGE_4_3);
    await settle();
    clock.advance(40);
    pump(clock);
    cancellation.abort();
    await done;
    pump(clock);

    expect(stage.capture().background).toEqual({ assetId: 'bg2' });
    expect(lastFrameDraws(mock)).toBe(1);
    expect(mock.deletedTextures).toHaveLength(1);
    stage.dispose();
  });

  it('draws a placeholder quad when the background fails to load', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const done = stage.background('bg1', { type: 'none' });
    loader.resolve('fake://bg1', null);
    await done;
    pump(clock);

    expect(lastFrameDraws(mock)).toBe(1);
    expect(mock.lastUniform('u_tint')).toEqual([11 / 255, 16 / 255, 34 / 255]);
    expectRect(mock.lastUniform('u_rect'), [0, 0, 1920, 1080]);
    stage.dispose();
  });

  it('resizes the backing store with the viewport', () => {
    const { stage, env, canvas, clock } = createGlStage();
    pump(clock);
    expect(canvas.width).toBe(1920);
    env.setSize(960, 540);
    expect(canvas.width).toBe(960);
    expect(canvas.height).toBe(540);
    stage.dispose();
    expect(() => env.setSize(800, 600)).not.toThrow();
  });
});
