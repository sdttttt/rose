/**
 * Service used by UI plugins to temporarily disable click-to-advance while a
 * modal or menu is open.
 */

import { createServiceToken } from '@rose/plugin-sdk';

export interface InputControl {
  setEnabled(enabled: boolean): void;
}

export const InputControlToken = createServiceToken<InputControl>('dom.input');
