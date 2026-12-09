/**
 * camera: stage-level camera effects (shake, zoom, pan).
 *
 * Commands:
 * - `camera.shake` { intensity?, durationMs? } — decaying random offsets
 * - `camera.zoom`  { scale?, durationMs?, x?, y? } — zoom toward a focus point
 * - `camera.pan`   { dx?, dy?, durationMs? }   — move the view by design px
 * - `camera.reset` { durationMs? }             — ease back to identity
 *
 * Implementation: CSS transforms on the layer stack's stage container,
 * tweened by presentation-core's `animate` (Clock-driven, cancellable).
 * Transforms are presentation state — they are never captured into saves,
 * so loading a save resets the camera to identity (same trade-off as
 * Ren'Py's camera moves).
 *
 * Coordination note (pressure-test): camera owns the stage transform
 * exclusively; concurrent command sequences compose by replacement — a new
 * effect cancels the previous tween and starts from the current transform.
 * Other plugins must not write `stage.style.transform`.
 */

import type { JsonValue, Plugin } from '@rose/plugin-sdk';
import { animate, easeOutCubic, type LayerService } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';

export interface CameraOptions {
  /** Default shake intensity in design px. Defaults to 14. */
  shakeIntensity?: number;
  /** Default effect duration. Defaults to 420ms. */
  durationMs?: number;
}

interface TransformState {
  scale: number;
  x: number;
  y: number;
}

export function createCameraPlugin(options: CameraOptions = {}): Plugin {
  const defaultIntensity = options.shakeIntensity ?? 14;
  const defaultDuration = options.durationMs ?? 420;
  let layers: LayerService | null = null;
  let generation = 0;

  function readNumber(args: Record<string, JsonValue>, key: string): number | undefined {
    const value = args[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  }

  function asArgs(raw: unknown): Record<string, JsonValue> {
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, JsonValue>) : {};
  }

  /**
   * Writes the current state as a CSS transform on the stage container.
   * The stage's own stylesheet centers it with
   * `transform: translate(-50%, -50%) scale(var(--lp-scale))`, so the base
   * offsets must be preserved — overwriting them teleports the stage.
   */
  function apply(stage: HTMLElement, state: TransformState): void {
    stage.style.transformOrigin = 'center';
    stage.style.transform = `translate(calc(-50% + ${state.x}px), calc(-50% + ${state.y}px)) scale(${state.scale})`;
  }

  function current(stage: HTMLElement): TransformState {
    const existing = stage.style.transform;
    const scale = /scale\(([\d.]+)\)/.exec(existing);
    const translate =
      /translate\(calc\(-50% \+ (-?[\d.]+)px\), calc\(-50% \+ (-?[\d.]+)px\)\)/.exec(existing);
    return {
      scale: scale ? Number(scale[1]) : 1,
      x: translate ? Number(translate[1]) : 0,
      y: translate ? Number(translate[2]) : 0,
    };
  }

  return {
    id: 'avg.camera',
    order: 63,
    setup(context) {
      layers = context.services.get(LayerServiceToken);
      void layers;

      context.track(
        context.commands.register('camera.shake', async (raw, commandContext) => {
          if (!layers) return;
          const args = asArgs(raw);
          const intensity = readNumber(args, 'intensity') ?? defaultIntensity;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const stage = layers.stage;
          const myGeneration = ++generation;
          await animate(
            { durationMs, clock: context.host.clock, token: commandContext.signal },
            (progress) => {
              if (myGeneration !== generation) return;
              // Linear decay envelope; random direction each frame tick.
              const decay = 1 - progress;
              const x = (Math.random() * 2 - 1) * intensity * decay;
              const y = (Math.random() * 2 - 1) * intensity * decay;
              apply(stage, { ...current(stage), x, y });
            },
          );
          if (myGeneration === generation) {
            // Land exactly back on identity to avoid drift (the CSS class
            // supplies the centering offsets).
            apply(stage, { scale: 1, x: 0, y: 0 });
          }
        }),
      );

      context.track(
        context.commands.register('camera.zoom', async (raw, commandContext) => {
          if (!layers) return;
          const args = asArgs(raw);
          const target = readNumber(args, 'scale') ?? 1.15;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const stage = layers.stage;
          const from = current(stage);
          const myGeneration = ++generation;
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              if (myGeneration !== generation) return;
              apply(stage, {
                scale: from.scale + (target - from.scale) * progress,
                x: from.x,
                y: from.y,
              });
            },
          );
        }),
      );

      context.track(
        context.commands.register('camera.pan', async (raw, commandContext) => {
          if (!layers) return;
          const args = asArgs(raw);
          const dx = readNumber(args, 'dx') ?? 0;
          const dy = readNumber(args, 'dy') ?? 0;
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const stage = layers.stage;
          const from = current(stage);
          const myGeneration = ++generation;
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              if (myGeneration !== generation) return;
              apply(stage, {
                scale: from.scale,
                x: from.x + dx * progress,
                y: from.y + dy * progress,
              });
            },
          );
        }),
      );

      context.track(
        context.commands.register('camera.reset', async (raw, commandContext) => {
          if (!layers) return;
          const args = asArgs(raw);
          const durationMs = readNumber(args, 'durationMs') ?? defaultDuration;
          const stage = layers.stage;
          const from = current(stage);
          const myGeneration = ++generation;
          await animate(
            {
              durationMs,
              clock: context.host.clock,
              easing: easeOutCubic,
              token: commandContext.signal,
            },
            (progress) => {
              if (myGeneration !== generation) return;
              apply(stage, {
                scale: from.scale + (1 - from.scale) * progress,
                x: from.x * (1 - progress),
                y: from.y * (1 - progress),
              });
            },
          );
        }),
      );
    },
  };
}
