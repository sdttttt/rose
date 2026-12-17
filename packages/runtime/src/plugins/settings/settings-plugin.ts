/**
 * Built-in settings plugin (order 10).
 *
 * Runs before the audio plugin so volume settings are available on setup.
 */

import type { Plugin } from '@rose/plugin-sdk';
import { SettingsServiceToken } from '@rose/plugin-sdk';
import { SettingsServiceImpl } from './settings-service';

export function createSettingsPlugin(): Plugin {
  return {
    id: 'settings',
    order: 10,
    async setup(context) {
      const service = new SettingsServiceImpl(
        context.storage,
        context.host.clock,
        context.hooks,
        (error) => context.log.error('Settings error', error),
      );
      // Service registrations are collected automatically; the service's own
      // disposal still needs an explicit track.
      context.services.provide(SettingsServiceToken, service);
      context.track(() => service.dispose());
      await service.load();
    },
  };
}
