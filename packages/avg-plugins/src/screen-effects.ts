/**
 * screen-effects: flash, tint, and overlay effects on a dedicated layer.
 *
 * Commands:
 * - `fx.flash` { color?, durationMs? }  — full-layer color flash that fades out
 * - `fx.tint`  { color?, opacity?, durationMs? } — persistent color wash
 * - `fx.clear` { durationMs? }          — fades any effect layer out
 *
 * The layer sits below the transition layer (z 65 vs 70), so a scripted
 * `fade` still covers effects, and above UI content is unaffected because
 * effects are translucent overlays with `pointer-events: none`.
 *
 * Effects are presentation state: never captured into saves, reset to
 * cleared on restore. `track()` removes the layer on teardown.
 */

import type { JsonValue, Plugin } from '@rose/plugin-sdk';
import { animate, easeOutCubic } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';

export interface ScreenEffectsOptions {
  /** Default flash color. Defaults to white. */
  flashColor?: string;
  /** Default effect duration. Defaults to 380ms. */
  durationMs?: number;
  /** Default tint opacity. Defaults to 0.25. */
  tintOpacity?: number;
}

export function createScreenEffectsPlugin(options: ScreenEffectsOptions = {}): Plugin {
  const flashColor = options.flashColor ?? '#ffffff';
  const defaultDuration = options.durationMs ?? 380;
  const tintOpacity = options.tintOpacity ?? 0.25;

  function asArgs(raw: unknown): Record<string, JsonValue> {
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, JsonValue>) : {};
  }

  function readString(args: Record<string, JsonValue>, key: string): string | undefined {
    const value = args[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }

  function readNumber(args: Record<string, JsonValue>, key: string): number | undefined {
    const value = args[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  return {
    id: 'avg.screen-effects',
    order: 64,
    requires: [LayerServiceToken],
    setup(context) {
      // Declared as a hard dependency above, so the service always exists.
      const layers = context.services.get(LayerServiceToken);
      const handle = layers.create('avg-fx', { zIndex: 65 });
      context.track(() => handle.remove());
      const fxLayer = handle.element;
      fxLayer.style.pointerEvents = 'none';
      fxLayer.style.background = 'transparent';

      const setOpacity = (opacity: number): void => {
        fxLayer.style.opacity = String(opacity);
      };

      context.track(
        context.commands.register('fx.flash', async (raw, commandContext) => {
          const args = asArgs(raw);
          const color = readString(args, 'color') ?? flashColor;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          fxLayer.style.background = color;
          setOpacity(1);
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              setOpacity(1 - progress);
            },
          );
          setOpacity(0);
        }),
      );

      context.track(
        context.commands.register('fx.tint', async (raw, commandContext) => {
          const args = asArgs(raw);
          const color = readString(args, 'color') ?? '#000000';
          const target = readNumber(args, 'opacity') ?? tintOpacity;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          fxLayer.style.background = color;
          const from = Number(fxLayer.style.opacity || '0');
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              setOpacity(from + (target - from) * progress);
            },
          );
          setOpacity(target);
        }),
      );

      context.track(
        context.commands.register('fx.clear', async (raw, commandContext) => {
          const args = asArgs(raw);
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const from = Number(fxLayer.style.opacity || '0');
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              setOpacity(from * (1 - progress));
            },
          );
          setOpacity(0);
          fxLayer.style.background = 'transparent';
        }),
      );
    },
  };
}
