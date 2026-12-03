/**
 * Demo theme overrides. Anything omitted falls back to the package defaults.
 */

import type { ThemeTokens } from '@rose/bootstrap-web';

export const demoTheme: Partial<ThemeTokens> = {
  fontFamily: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", "Microsoft YaHei", serif',
  textColor: '#f8f1df',
  boxBackground: 'rgba(6, 11, 24, 0.9)',
  boxBorderColor: 'rgba(255, 209, 102, 0.5)',
  accentColor: '#ffd166',
  choiceBackground: 'rgba(11, 19, 38, 0.94)',
  choiceHoverBackground: 'rgba(37, 52, 88, 0.97)',
};
