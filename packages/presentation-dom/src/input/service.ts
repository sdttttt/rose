import { createServiceToken } from '@rose/plugin-sdk';

export interface InputControl {
  setEnabled(enabled: boolean): void;
}

export const InputControlToken = createServiceToken<InputControl>('dom.input');
