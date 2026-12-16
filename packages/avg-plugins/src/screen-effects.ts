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
 * Save model: the persistent tint `{ color, opacity }` is semantic stage
 * state contributed through `collectStageState` / `applyStageState`, so a
 * loaded save restores the wash exactly. `fx.flash` is transient by design
 * and never part of the slice — it paints over the tint and restores it
 * afterwards. A fresh run (`story:start` with `restore: false`) clears the
 * layer; the restore flag gates the reset so it cannot clobber the restored
 * slice. `track()` removes the layer on teardown.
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

/** The persistent wash; the single source of truth for the slice. */
interface TintState {
  color: string;
  opacity: number;
}

const CLEAR_TINT: TintState = { color: 'transparent', opacity: 0 };

function parseTint(data: JsonValue): TintState | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, JsonValue>;
  const color = record['color'];
  const opacity = record['opacity'];
  if (
    typeof color !== 'string' ||
    typeof opacity !== 'number' ||
    !Number.isFinite(opacity) ||
    opacity < 0 ||
    opacity > 1
  ) {
    return null;
  }
  return { color, opacity };
}

export function createScreenEffectsPlugin(options: ScreenEffectsOptions = {}): Plugin {
  const flashColor = options.flashColor ?? '#ffffff';
  const defaultDuration = options.durationMs ?? 380;
  const tintOpacity = options.tintOpacity ?? 0.25;
  // Assigned by setup; the save hooks below delegate to these.
  let collectState: (() => JsonValue | undefined) | undefined;
  let applyState: ((data: JsonValue) => void) | undefined;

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

      // Single source of truth; the layer styles are a projection.
      let tint: TintState = { ...CLEAR_TINT };
      const paint = (next: TintState): void => {
        tint = next;
        fxLayer.style.background = next.color;
        fxLayer.style.opacity = String(next.opacity);
      };

      collectState = () =>
        tint.opacity > 0 ? { v: 1, color: tint.color, opacity: tint.opacity } : undefined;
      applyState = (data) => {
        const parsed = parseTint(data);
        if (!parsed) {
          context.log.warn('screen-effects: invalid stage slice; clearing the layer');
          paint({ ...CLEAR_TINT });
          return;
        }
        paint(parsed);
      };

      context.track(
        context.commands.register('fx.flash', async (raw, commandContext) => {
          const args = asArgs(raw);
          const color = readString(args, 'color') ?? flashColor;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const base = { ...tint };
          paint({ color, opacity: 1 });
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              fxLayer.style.opacity = String(1 - progress);
            },
          );
          // A flash is transient: put the persistent wash back underneath.
          paint(base);
        }),
      );

      context.track(
        context.commands.register('fx.tint', async (raw, commandContext) => {
          const args = asArgs(raw);
          const color = readString(args, 'color') ?? '#000000';
          const target = readNumber(args, 'opacity') ?? tintOpacity;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const from = tint.opacity;
          fxLayer.style.background = color;
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              fxLayer.style.opacity = String(from + (target - from) * progress);
            },
          );
          paint({ color, opacity: target });
        }),
      );

      context.track(
        context.commands.register('fx.clear', async (raw, commandContext) => {
          const args = asArgs(raw);
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const from = tint.opacity;
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              fxLayer.style.opacity = String(from * (1 - progress));
            },
          );
          paint({ ...CLEAR_TINT });
        }),
      );

      // A fresh run clears the layer; on a restore the framework applies the
      // saved wash through applyStageState instead.
      context.track(
        context.runtime.on('story:start', (payload) => {
          if (!payload.restore) paint({ ...CLEAR_TINT });
        }),
      );
    },

    collectStageState() {
      return collectState?.();
    },

    applyStageState(data) {
      applyState?.(data);
    },
  };
}
