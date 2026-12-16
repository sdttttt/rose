/**
 * cinematic: hides the UI chrome during specified scenes, restoring on exit.
 *
 * Config: a list of scene ids (or a predicate) that play "cinematic". On
 * `scene:enter` the plugin hides the UI layer; on `scene:exit` (or destroy)
 * it restores. Click-to-advance stays enabled — cinematic scenes are about
 * visual clutter, not input blocking. `input.disable`/`input.enable`
 * commands are provided for scenes that need a static tableau.
 *
 * Architecture note (pressure-test): `InputControlToken` is a coarse global
 * switch — it cannot express "block advance but keep UI clicks". If a
 * minigame plugin and cinematic mode both toggle it, last writer wins. That
 * capability-split is a core-side evolution candidate.
 */

import type { Plugin } from '@rose/plugin-sdk';
import type { LayerService } from '@rose/presentation-core';
import { LayerServiceToken, InputControlToken } from '@rose/presentation-dom';

export interface CinematicOptions {
  /** Scene ids that play cinematic. Empty by default. */
  scenes?: string[];
  /** Alternatively, decide per scene id. Takes priority over `scenes`. */
  isCinematic?: (sceneId: string) => boolean;
}

export function createCinematicPlugin(options: CinematicOptions = {}): Plugin {
  const cinematicSet = new Set(options.scenes ?? []);
  const decide = options.isCinematic ?? ((sceneId: string) => cinematicSet.has(sceneId));
  let layers: LayerService | null = null;
  let uiVisible = true;

  const setUi = (visible: boolean): void => {
    if (!layers || uiVisible === visible) return;
    uiVisible = visible;
    layers.get('ui').hidden = !visible;
    // The choices layer stays visible: choices are player interaction, not
    // UI chrome — a cinematic scene can still ask a question.
  };

  return {
    id: 'avg.cinematic',
    order: 65,
    requires: [LayerServiceToken],
    setup(context) {
      layers = context.services.get(LayerServiceToken);
      const input = context.services.tryGet(InputControlToken);

      context.track(
        context.hooks.on('scene:enter', (payload) => {
          setUi(!decide(payload.sceneId));
        }),
      );
      context.track(
        context.hooks.on('scene:exit', () => {
          // Leaving a cinematic scene restores chrome; entering the next
          // scene re-evaluates immediately after.
          setUi(true);
        }),
      );
      context.track(() => setUi(true));

      context.track(
        context.commands.register('input.disable', () => {
          input?.setEnabled(false);
        }),
      );
      context.track(
        context.commands.register('input.enable', () => {
          input?.setEnabled(true);
        }),
      );
    },
  };
}
