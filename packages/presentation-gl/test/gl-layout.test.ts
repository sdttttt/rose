import { describe, expect, it } from 'vitest';
import { backgroundDrawRect, characterDrawRect } from '../src/gl/layout';

const DESIGN = { width: 1920, height: 1080 };

describe('backgroundDrawRect', () => {
  it('fills the stage exactly at 16:9', () => {
    expect(backgroundDrawRect(16 / 9, DESIGN)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it('center-crops a wider-than-stage image (object-fit: cover)', () => {
    const rect = backgroundDrawRect(3, DESIGN);
    expect(rect.width).toBe(3240);
    expect(rect.height).toBe(1080);
    expect(rect.x).toBeCloseTo(-660);
    expect(rect.y).toBe(0);
  });

  it('center-crops a narrower image horizontally', () => {
    const rect = backgroundDrawRect(1, DESIGN);
    expect(rect.width).toBe(1920);
    expect(rect.height).toBe(1920);
    expect(rect.x).toBe(0);
    expect(rect.y).toBeCloseTo(-420);
  });

  it('falls back to a full-stage rect for non-positive aspects', () => {
    expect(backgroundDrawRect(0, DESIGN)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
    expect(backgroundDrawRect(Number.NaN, DESIGN)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });
});

describe('characterDrawRect', () => {
  it('centers on the default slot at 84% height, bottom-aligned', () => {
    const rect = characterDrawRect({ assetId: 'a', at: 'center' }, 0.5, DESIGN);
    const height = 1080 * 0.84;
    expect(rect.height).toBeCloseTo(height);
    expect(rect.width).toBeCloseTo(height * 0.5);
    expect(rect.x).toBeCloseTo(960 - (height * 0.5) / 2);
    expect(rect.y).toBeCloseTo(1080 - height);
  });

  it('uses the named slots and numeric percentages', () => {
    const height = 1080 * 0.84;
    const width = height * 0.5;
    expect(characterDrawRect({ assetId: 'a', at: 'left' }, 0.5, DESIGN).x).toBeCloseTo(
      0.26 * 1920 - width / 2,
    );
    expect(characterDrawRect({ assetId: 'a', at: 'right' }, 0.5, DESIGN).x).toBeCloseTo(
      0.74 * 1920 - width / 2,
    );
    expect(characterDrawRect({ assetId: 'a', at: 30 }, 0.5, DESIGN).x).toBeCloseTo(576 - width / 2);
  });

  it('applies scale around the bottom anchor', () => {
    const rect = characterDrawRect({ assetId: 'a', at: 'center', scale: 2 }, 0.5, DESIGN);
    expect(rect.height).toBeCloseTo(1080 * 0.84 * 2);
    expect(rect.y).toBeCloseTo(1080 - 1080 * 0.84 * 2);
  });

  it('ignores flip (UV handles mirroring) and falls back for bad aspects', () => {
    const flipped = characterDrawRect({ assetId: 'a', at: 'center', flip: true }, 0.5, DESIGN);
    const plain = characterDrawRect({ assetId: 'a', at: 'center' }, 0.5, DESIGN);
    expect(flipped).toEqual(plain);

    const failed = characterDrawRect({ assetId: 'a', at: 'center' }, 0, DESIGN);
    expect(failed.width).toBeCloseTo(1080 * 0.84 * (16 / 9));
  });
});
