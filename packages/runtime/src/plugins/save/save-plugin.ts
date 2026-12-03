/**
 * Built-in save plugin (order 30).
 *
 * Auto-save is requested when entering a scene, after a choice, every fifth
 * line, and when the page is hidden.
 */

import type { Plugin } from '@rose/plugin-sdk';
import { SaveServiceToken } from '@rose/plugin-sdk';
import { SaveServiceImpl } from './save-service';

export function createSavePlugin(): Plugin {
  let service: SaveServiceImpl | null = null;
  let sayCount = 0;

  return {
    id: 'save',
    order: 30,
    setup(context) {
      service = new SaveServiceImpl(
        context.runtime,
        context.storage,
        context.host.clock,
        context.host.env,
        context.hooks,
        context.log,
      );
      const save = service;
      context.track(context.services.provide(SaveServiceToken, save));
      context.track(() => save.dispose());

      context.track(
        context.hooks.on('scene:enter', () => {
          save.scheduleAuto();
        }),
      );
      context.track(
        context.hooks.on('choice:select', () => {
          save.scheduleAuto();
        }),
      );
      context.track(
        context.hooks.on('say:show', () => {
          sayCount += 1;
          // Roughly every fifth line; scheduleAuto applies the actual debounce.
          if (sayCount % 5 === 0) save.scheduleAuto();
        }),
      );
      context.track(
        context.host.env.onVisibilityChange((hidden) => {
          save.flushOnHide(hidden);
        }),
      );
    },
  };
}
