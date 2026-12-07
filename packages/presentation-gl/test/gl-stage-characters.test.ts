import { afterEach, describe, expect, it } from 'vitest';
import {
  createCancellation,
  createGlStage,
  expectRect,
  IMAGE_3_4,
  IMAGE_4_3,
  lastFrameDraws,
  lastFrameRects,
  pump,
  settle,
} from './helpers';

afterEach(() => {
  document.body.replaceChildren();
});

const NONE = { type: 'none' } as const;

/** DOM-equivalent rect: 84% height bottom-aligned, centered on the slot anchor. */
const RECTS = {
  center43: [355.2, 172.8, 1209.6, 907.2],
  left43: [-105.6, 172.8, 1209.6, 907.2],
  right43: [816, 172.8, 1209.6, 907.2],
  left34: [159, 172.8, 680.4, 907.2],
  numeric30: [576 - 604.8, 172.8, 1209.6, 907.2],
};

describe('GlStage characters', () => {
  it('draws DOM-equivalent rects for the default slot', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const done = stage.showCharacter('hero', 'alice', { transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await done;
    pump(clock);

    expect(lastFrameDraws(mock)).toBe(1);
    expectRect(mock.lastUniform('u_rect'), RECTS.center43);
    expect(mock.lastUniform('u_flip')).toEqual([0]);
    stage.dispose();
  });

  it('uses the named slots and numeric percentages', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const left = stage.showCharacter('l', 'alice', { at: 'left', transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await left;
    pump(clock);
    expectRect(mock.lastUniform('u_rect'), RECTS.left43);

    const numeric = stage.showCharacter('n', 'alice', { at: 30, transition: NONE });
    // Same asset: cached, no new load to settle.
    await numeric;
    pump(clock);
    expectRect(mock.lastUniform('u_rect'), RECTS.numeric30);
    stage.dispose();
  });

  it('applies scale and mirrors via UV flip', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const done = stage.showCharacter('hero', 'alice', {
      at: 'right',
      scale: 2,
      flip: true,
      transition: NONE,
    });
    loader.resolve('fake://alice', IMAGE_4_3);
    await done;
    pump(clock);
    expectRect(mock.lastUniform('u_rect'), [211.2, -734.4, 2419.2, 1814.4]);
    expect(mock.lastUniform('u_flip')).toEqual([1]);
    stage.dispose();
  });

  it('animates the appearance and settles at full opacity', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const done = stage.showCharacter('hero', 'alice', { transition: { durationMs: 100 } });
    loader.resolve('fake://alice', IMAGE_4_3);
    await settle();
    clock.advance(50);
    pump(clock);
    expect(mock.lastUniform('u_alpha')).toEqual([0.875]);
    clock.advance(50);
    pump(clock);
    await done;
    pump(clock);
    expect(mock.lastUniform('u_alpha')).toEqual([1]);
    stage.dispose();
  });

  it('replaces a slot, releasing the old texture with the newer sprite on top', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const first = stage.showCharacter('hero', 'alice', { transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await first;
    pump(clock);

    const second = stage.showCharacter('hero', 'bob', { at: 'left', transition: NONE });
    loader.resolve('fake://bob', IMAGE_3_4);
    await second;
    pump(clock);

    expect(lastFrameDraws(mock)).toBe(1);
    expectRect(mock.lastUniform('u_rect'), RECTS.left34);
    // The white placeholder texture is createdTextures[0]; alice was released.
    expect(mock.deletedTextures).toEqual([mock.createdTextures[1]]);
    stage.dispose();
  });

  it('keeps the texture alive when replacing with the same asset', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const first = stage.showCharacter('hero', 'alice', { transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await first;
    pump(clock);

    const second = stage.showCharacter('hero', 'alice', { at: 'right', transition: NONE });
    await second;
    pump(clock);

    expect(loader.urls).toEqual(['fake://alice']);
    expect(mock.deletedTextures).toHaveLength(0);
    expectRect(mock.lastUniform('u_rect'), RECTS.right43);
    stage.dispose();
  });

  it('removes hidden characters from capture immediately, freeing after the fade', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const shown = stage.showCharacter('hero', 'alice', { transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await shown;
    pump(clock);

    const done = stage.hideCharacter('hero', { durationMs: 100 });
    expect(stage.capture().characters).toEqual({});

    await settle();
    clock.advance(50);
    pump(clock);
    expect(lastFrameDraws(mock)).toBe(1);

    clock.advance(50);
    pump(clock);
    await done;
    const drawsBefore = mock.draws;
    pump(clock);
    expect(mock.draws).toBe(drawsBefore);
    expect(mock.deletedTextures).toHaveLength(1);
    stage.dispose();
  });

  it('hides instantly with a zero duration', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const shown = stage.showCharacter('hero', 'alice', { transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await shown;
    pump(clock);
    expect(lastFrameDraws(mock)).toBe(1);

    const drawsBefore = mock.draws;
    await stage.hideCharacter('hero', { type: 'none' });
    pump(clock);
    expect(mock.draws).toBe(drawsBefore);
    expect(mock.deletedTextures).toHaveLength(1);
    stage.dispose();
  });

  it('ignores unknown slots', async () => {
    const { stage } = createGlStage();
    await expect(stage.hideCharacter('nobody')).resolves.toBeUndefined();
    stage.dispose();
  });

  it('draws in z order, then insertion order for ties', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const back = stage.showCharacter('back', 'alice', { at: 'center', z: 1, transition: NONE });
    loader.resolve('fake://alice', IMAGE_4_3);
    await back;

    const tie = stage.showCharacter('tie', 'bob', { at: 'left', z: 1, transition: NONE });
    loader.resolve('fake://bob', IMAGE_4_3);
    await tie;

    const front = stage.showCharacter('front', 'carol', { at: 'right', z: 3, transition: NONE });
    loader.resolve('fake://carol', IMAGE_4_3);
    await front;
    pump(clock);

    const rects = lastFrameRects(mock);
    expect(rects).toHaveLength(3);
    expectRect(rects[0], RECTS.center43);
    expectRect(rects[1], RECTS.left43);
    expectRect(rects[2], RECTS.right43);
    stage.dispose();
  });

  it('skips sprites whose texture has not settled yet', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const done = stage.showCharacter('hero', 'alice', { transition: NONE });
    pump(clock);
    expect(lastFrameDraws(mock)).toBe(0);

    loader.resolve('fake://alice', IMAGE_4_3);
    await done;
    pump(clock);
    expect(lastFrameDraws(mock)).toBe(1);
    stage.dispose();
  });

  it('applies the final frame when the show token aborts', async () => {
    const { stage, mock, clock, loader } = createGlStage();
    const cancellation = createCancellation();
    const done = stage.showCharacter(
      'hero',
      'alice',
      { transition: { durationMs: 100 } },
      cancellation.token,
    );
    loader.resolve('fake://alice', IMAGE_4_3);
    await settle();
    clock.advance(40);
    pump(clock);
    cancellation.abort();
    await done;
    pump(clock);
    expect(mock.lastUniform('u_alpha')).toEqual([1]);
    stage.dispose();
  });
});
