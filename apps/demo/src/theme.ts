/**
 * Demo theme overrides. Anything omitted falls back to the package defaults.
 */

import type { ThemeTokens } from '@rose/bootstrap-web';

export const demoTheme: Partial<ThemeTokens> = {
  fontFamily:
    '"Noto Sans SC", "PingFang SC", "Heiti SC", "Source Han Sans SC", "Microsoft YaHei", sans-serif',
  textColor: '#ffffff',
  boxBackground: 'linear-gradient(to bottom, rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0.94))',
  boxBorderColor: 'rgba(255, 255, 255, 0.5)',
  accentColor: '#ffd166',
  choiceBackground: 'linear-gradient(to bottom, rgba(14, 14, 16, 0.92), rgba(0, 0, 0, 0.95))',
  choiceHoverBackground: 'rgba(255, 255, 255, 0.18)',
};
