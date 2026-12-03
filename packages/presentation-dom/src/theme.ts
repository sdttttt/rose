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
  fontFamily: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", "Microsoft YaHei", serif',
  textColor: '#f7f0e2',
  boxBackground: 'rgba(8, 14, 28, 0.86)',
  boxBorderColor: 'rgba(255, 209, 102, 0.42)',
  accentColor: '#ffd166',
  choiceBackground: 'rgba(13, 22, 44, 0.9)',
  choiceHoverBackground: 'rgba(38, 54, 92, 0.96)',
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
