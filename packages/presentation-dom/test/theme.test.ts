import { describe, expect, it } from 'vitest';
import { applyTheme, DEFAULT_THEME } from '../src/theme';
import { el } from '../src/dom/dom';

describe('applyTheme', () => {
  it('applies all default theme tokens as CSS variables', () => {
    const element = el('div');
    const merged = applyTheme(element);
    expect(merged).toEqual(DEFAULT_THEME);
    expect(element.style.getPropertyValue('--lp-font')).toBe(DEFAULT_THEME.fontFamily);
    expect(element.style.getPropertyValue('--lp-text-color')).toBe(DEFAULT_THEME.textColor);
    expect(element.style.getPropertyValue('--lp-box-bg')).toBe(DEFAULT_THEME.boxBackground);
    expect(element.style.getPropertyValue('--lp-box-border')).toBe(DEFAULT_THEME.boxBorderColor);
    expect(element.style.getPropertyValue('--lp-accent')).toBe(DEFAULT_THEME.accentColor);
    expect(element.style.getPropertyValue('--lp-choice-bg')).toBe(DEFAULT_THEME.choiceBackground);
    expect(element.style.getPropertyValue('--lp-choice-hover')).toBe(
      DEFAULT_THEME.choiceHoverBackground,
    );
  });

  it('merges partial overrides with the defaults', () => {
    const element = el('div');
    const merged = applyTheme(element, { accentColor: '#ff0000', textColor: '#ffffff' });
    expect(merged.accentColor).toBe('#ff0000');
    expect(merged.textColor).toBe('#ffffff');
    expect(merged.fontFamily).toBe(DEFAULT_THEME.fontFamily);
    expect(element.style.getPropertyValue('--lp-accent')).toBe('#ff0000');
    expect(element.style.getPropertyValue('--lp-font')).toBe(DEFAULT_THEME.fontFamily);
  });
});
