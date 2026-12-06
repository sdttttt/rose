/**
 * Optional debug plugin (order 50).
 *
 * Exposes a `DebugService` over the internal side-channel into the
 * interpreter: breakpoints with pause/resume/step, label jumps, variable
 * writes, and snapshot subscriptions. Not enabled by default — hosts add it
 * through `plugins` when they want debugging tools.
 */

import type { DebugService, Plugin, PluginContext } from '@rose/plugin-sdk';
import { DebugServiceToken } from '@rose/plugin-sdk';
import { getDebugChannel } from '../../kernel/debug-channel';

export function createDebugPlugin(): Plugin {
  return {
    id: 'debug',
    order: 50,
    setup(context: PluginContext): void {
      const channel = getDebugChannel(context.runtime);
      if (!channel) {
        context.log.warn('Debug channel unavailable on this runtime; debug service skipped.');
        return;
      }
      const service: DebugService = {
        inspect: () => context.runtime.inspect(),
        jumpToLabel: (sceneId, label) => channel.jumpToLabel(sceneId, label),
        setVar: (name, value) => channel.setVar(name, value),
        step: () => channel.step(),
        resume: () => channel.resume(),
        setBreakpoints: (points) => channel.setBreakpoints(points),
        subscribe: (callback) => channel.subscribe(callback),
      };
      context.services.provide(DebugServiceToken, service);
    },
  };
}
