import { describe, expect, it } from 'vitest';
import { computeStageScale, characterLeft, el } from '../src';

describe('DOM helpers', () => {
  it('creates elements without innerHTML', () => {
    const element = el('div', {
      className: 'test',
      text: '<b>safe</b>',
      dataset: { lpUi: 'true' },
      attrs: { role: 'note' },
    });
    expect(element.tagName).toBe('DIV');
    expect(element.className).toBe('test');
    expect(element.textContent).toBe('<b>safe</b>');
    expect(element.querySelector('b')).toBeNull();
    expect(element.dataset.lpUi).toBe('true');
    expect(element.getAttribute('role')).toBe('note');
  });

  it('computes letterbox scale', () => {
    expect(
      computeStageScale({ width: 1280, height: 720 }, { width: 1920, height: 1080 }),
    ).toBeCloseTo(2 / 3);
    expect(computeStageScale({ width: 1920, height: 1200 }, { width: 1920, height: 1080 })).toBe(1);
    expect(computeStageScale({ width: 0, height: 0 }, { width: 1920, height: 1080 })).toBe(1);
  });

  it('positions characters by slot', () => {
    expect(characterLeft('left')).toBe('26%');
    expect(characterLeft('center')).toBe('50%');
    expect(characterLeft('right')).toBe('74%');
    expect(characterLeft(42)).toBe('42%');
  });
});
