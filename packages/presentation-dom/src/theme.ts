/**
 * Theme tokens exposed as CSS variables.
 * Stories can override a subset; missing values fall back to the defaults.
 */

export interface ThemeTokens {
  fontFamily: string;
  textColor: string;
  boxBackground: string;
  boxBorderColor: string;
  accentColor: string;
  choiceBackground: string;
  choiceHoverBackground: string;
}

export const DEFAULT_THEME: ThemeTokens = {
  fontFamily:
    '"Noto Sans SC", "PingFang SC", "Heiti SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif',
  textColor: '#ffffff',
  // Dialogue backdrop: a bottom scrim that fades to transparent, blending
  // into the scene instead of drawing a hard box.
  boxBackground:
    'linear-gradient(to top, rgba(5, 8, 18, 0.82), rgba(5, 8, 18, 0.46) 52%, rgba(5, 8, 18, 0))',
  boxBorderColor: 'rgba(255, 255, 255, 0.45)',
  accentColor: '#ffd166',
  choiceBackground: 'linear-gradient(to bottom, rgba(12, 12, 14, 0.92), rgba(0, 0, 0, 0.95))',
  choiceHoverBackground: 'rgba(255, 255, 255, 0.16)',
};

/** Merges a partial theme with the defaults and writes the CSS variables. */
export function applyTheme(element: HTMLElement, theme?: Partial<ThemeTokens>): ThemeTokens {
  const merged = { ...DEFAULT_THEME, ...theme };
  element.style.setProperty('--lp-font', merged.fontFamily);
  element.style.setProperty('--lp-text-color', merged.textColor);
  element.style.setProperty('--lp-box-bg', merged.boxBackground);
  element.style.setProperty('--lp-box-border', merged.boxBorderColor);
  element.style.setProperty('--lp-accent', merged.accentColor);
  element.style.setProperty('--lp-choice-bg', merged.choiceBackground);
  element.style.setProperty('--lp-choice-hover', merged.choiceHoverBackground);
  return merged;
}
