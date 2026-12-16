/**
 * camera: stage-level camera effects (shake, zoom, pan).
 *
 * Commands:
 * - `camera.shake` { intensity?, durationMs? }      — decaying random offsets
 * - `camera.zoom`  { scale?, durationMs?, x?, y? }  — zoom, optionally toward a focus point
 * - `camera.pan`   { dx?, dy?, durationMs? }        — move the view by design px
 * - `camera.reset` { durationMs? }                  — ease back to identity
 *
 * Where the transform lives: the camera owns the scene wrapper
 * (`LayerService.scene` — backgrounds, cg, characters, GL canvas) exclusively;
 * other plugins must not write its `style.transform`. Text, choices, UI, and
 * transitions live outside the wrapper, so camera effects never scale
 * subtitles or buttons. The wrapper is an `inset: 0` child of the stage, and
 * the stage's stylesheet transform already carries the viewport fit factor
 * (`--lp-scale`), so camera transforms operate in stage design px and stay
 * orthogonal to viewport scaling. Nothing here may multiply `--lp-scale` into
 * the camera transform (the stage already applies it — multiplying again
 * double-scales the scene) or re-apply the transform on resize (a stage
 * rescale does not change the wrapper's transform's meaning) — both shipped in
 * an earlier revision and both broke the framing.
 *
 * State ownership: `{ scale, x, y }` is plugin-local data and the single
 * source of truth; the DOM transform is a projection written by `commit()`.
 * State is never parsed back out of `style.transform`, so no read/write
 * ordering can desync it.
 *
 * Composition: effects compose by replacement — starting an effect aborts the
 * in-flight tween (through a plugin-local cancellation token, not the run's
 * command token) and starts from the current framing. `animate` applies a
 * forced final frame (progress 1) on abort; a fence counter keeps that write
 * out of a replacement (zoom/pan freeze at their mid-flight framing), while
 * shake uses the same path deliberately to settle back onto its base pose.
 *
 * Cancellation discipline: handlers merge the run's `commandContext.signal`
 * with the local token, so `stop()`/`destroy()` settle handlers promptly —
 * zoom/pan/reset jump to their targets (skip semantics), shake lands on its
 * base. A handler that ignores the signal would deadlock the run loop.
 *
 * Save model: the framing `{ scale, x, y }` is semantic stage state — it is
 * contributed through `collectStageState` / `applyStageState`, so a loaded
 * save restores the exact framing. A fresh run (`story:start` with
 * `restore: false`) still snaps back to identity; the restore flag gates the
 * reset so it cannot clobber the restored slice.
 */

import type { CancellationToken, CommandMetadata, JsonValue, Plugin } from '@rose/plugin-sdk';
import { animate, easeOutCubic, linear, type Easing } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';

export interface CameraOptions {
  /** Default shake intensity in design px. Defaults to 14. */
  shakeIntensity?: number;
  /** Default effect duration. Defaults to 420ms. */
  durationMs?: number;
}

/** Camera framing in stage design coordinates. */
interface CameraState {
  /** Multiplicative zoom; 1 is unzoomed. */
  scale: number;
  /** Scene translation in design px; positive x moves the scene right. */
  x: number;
  y: number;
}

const IDENTITY: CameraState = { scale: 1, x: 0, y: 0 };

/** Parses a stage slice produced by `collectStageState` (versioned, v1). */
function parseFraming(data: JsonValue): CameraState | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, JsonValue>;
  const scale = record['scale'];
  const x = record['x'];
  const y = record['y'];
  if (
    typeof scale !== 'number' ||
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    !Number.isFinite(scale) ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return null;
  }
  return { scale, x, y };
}

const CAMERA_COMMANDS = ['camera.shake', 'camera.zoom', 'camera.pan', 'camera.reset'] as const;

function readNumber(args: Record<string, JsonValue>, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asArgs(raw: unknown): Record<string, JsonValue> {
  return typeof raw === 'object' && raw !== null ? (raw as Record<string, JsonValue>) : {};
}

function metadataFor(name: (typeof CAMERA_COMMANDS)[number]): CommandMetadata {
  return {
    summary: `camera: ${name}`,
    validateArgs(args, report) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        report('args must be an object');
        return;
      }
      const record = args as Record<string, JsonValue>;
      if (record['durationMs'] !== undefined && readNumber(record, 'durationMs') === undefined) {
        report('durationMs must be a finite number', { path: ['durationMs'] });
      }
      if (name === 'camera.shake') {
        if (record['intensity'] !== undefined && readNumber(record, 'intensity') === undefined) {
          report('intensity must be a finite number', { path: ['intensity'] });
        }
      } else if (name === 'camera.zoom') {
        if (record['scale'] !== undefined) {
          const scale = readNumber(record, 'scale');
          if (scale === undefined || scale <= 0) {
            report('scale must be a positive finite number', { path: ['scale'] });
          }
        }
        for (const key of ['x', 'y'] as const) {
          if (record[key] !== undefined && readNumber(record, key) === undefined) {
            report(`${key} must be a finite number`, { path: [key] });
          }
        }
      } else if (name === 'camera.pan') {
        for (const key of ['dx', 'dy'] as const) {
          if (record[key] !== undefined && readNumber(record, key) === undefined) {
            report(`${key} must be a finite number`, { path: [key] });
          }
        }
      }
    },
  };
}

/**
 * Compile-time metadata catalog for every command this plugin registers. Wire
 * it into `compileStory({ commandMetadata })` (like
 * `VARS_EXTRAS_COMMAND_METADATA`) to catch malformed args before a run.
 */
export const CAMERA_COMMAND_METADATA: Record<string, CommandMetadata> = Object.fromEntries(
  CAMERA_COMMANDS.map((name) => [name, metadataFor(name)]),
);

interface EffectToken {
  token: CancellationToken;
  /** Aborts through the local switch (replacement). */
  abort(): void;
  /** Detaches the external signal listener; call when the handler settles. */
  dispose(): void;
}

/**
 * One camera effect's cancellation token: the union of the run's command
 * signal (stop/destroy must settle the handler) and a plugin-local switch
 * (replacement aborts the effect even though the run keeps going).
 */
function createEffectToken(external: CancellationToken): EffectToken {
  let local = false;
  let listeners: Array<() => void> = [];
  const fire = (): void => {
    const snapshot = listeners;
    listeners = [];
    for (const listener of snapshot) listener();
  };
  const token: CancellationToken = {
    get aborted() {
      return local || external.aborted;
    },
    onAbort(callback) {
      listeners.push(callback);
      return () => {
        listeners = listeners.filter((entry) => entry !== callback);
      };
    },
  };
  const offExternal = external.onAbort(() => {
    if (local) return;
    local = true;
    fire();
  });
  return {
    token,
    abort(): void {
      if (local) return;
      local = true;
      offExternal();
      fire();
    },
    dispose(): void {
      offExternal();
      listeners = [];
    },
  };
}

export function createCameraPlugin(options: CameraOptions = {}): Plugin {
  const defaultIntensity = options.shakeIntensity ?? 14;
  const defaultDuration = options.durationMs ?? 420;
  // Assigned by setup; the save hooks below delegate to these.
  let collectState: (() => JsonValue) | undefined;
  let applyState: ((data: JsonValue) => void) | undefined;
  return {
    id: 'avg.camera',
    order: 63,
    requires: [LayerServiceToken],
    setup(context) {
      // Declared as a hard dependency above, so the service always exists.
      const layers = context.services.get(LayerServiceToken);
      // The scene wrapper (bg/cg/chars + GL canvas) is the camera's exclusive
      // transform target; text, choices, and UI live outside it and keep their
      // screen-space size during camera effects.
      const scene = layers.scene;
      scene.style.transformOrigin = 'center';

      // Single source of truth; the DOM transform is a projection of this.
      let state: CameraState = { ...IDENTITY };
      // Bumped whenever an effect replaces the in-flight one; guards the
      // forced final frame that `animate` applies on abort.
      let fence = 0;
      let active: { cancel(): void } | null = null;

      // Delegates for the save hooks on the plugin object below, which run
      // outside setup but only after it completed (PluginHost guarantees it).
      collectState = () => ({ v: 1, scale: state.scale, x: state.x, y: state.y });
      applyState = (data) => {
        const parsed = parseFraming(data);
        if (!parsed) {
          context.log.warn('camera: invalid stage slice; keeping identity');
          snapToIdentity();
          return;
        }
        // Restores never animate: snap straight onto the saved framing.
        replaceActive();
        commit(parsed);
      };

      const commit = (next: CameraState): void => {
        state = next;
        // Design-px translate + camera-only scale. No `--lp-scale` here: the
        // stage stylesheet already scales the whole stack to the viewport.
        scene.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
      };

      /** Stops the in-flight effect, leaving the framing as it currently is. */
      const replaceActive = (): void => {
        fence += 1;
        active?.cancel();
        active = null;
      };

      /** Snaps to identity with no tween (fresh run / loaded save). */
      const snapToIdentity = (): void => {
        replaceActive();
        commit({ ...IDENTITY });
      };

      /**
       * Drives one camera effect and owns the `active` slot. `frame` maps
       * eased progress to a camera state; `settle` commits the final framing
       * (also reached on an external abort, where `animate` applies progress
       * 1 before resolving — skip semantics). `onReplaced` runs instead of a
       * frame write when a newer effect took over: shake settles onto its
       * base pose there so no jitter leaks into the replacement.
       */
      async function runTween(
        signal: CancellationToken,
        durationMs: number,
        easing: Easing,
        frame: (progress: number) => CameraState,
        settle: () => void,
        onReplaced?: () => void,
      ): Promise<void> {
        const myFence = fence;
        const effect = createEffectToken(signal);
        const mine = { cancel: (): void => effect.abort() };
        active = mine;
        try {
          await animate(
            { durationMs, clock: context.host.clock, easing, token: effect.token },
            (progress) => {
              if (fence !== myFence) {
                onReplaced?.();
                return;
              }
              commit(frame(progress));
            },
          );
          if (fence === myFence) settle();
        } finally {
          if (active === mine) active = null;
          effect.dispose();
        }
      }

      /** Eases from the current framing to a target computed up front. */
      async function tweenTo(
        signal: CancellationToken,
        durationMs: number,
        targetOf: () => CameraState,
      ): Promise<void> {
        replaceActive();
        const from = { ...state };
        const target = targetOf();
        await runTween(
          signal,
          durationMs,
          easeOutCubic,
          (progress) => ({
            scale: from.scale + (target.scale - from.scale) * progress,
            x: from.x + (target.x - from.x) * progress,
            y: from.y + (target.y - from.y) * progress,
          }),
          () => commit(target),
        );
      }

      context.track(
        context.commands.register(
          'camera.shake',
          async (raw, commandContext) => {
            const args = asArgs(raw);
            const intensity = readNumber(args, 'intensity') ?? defaultIntensity;
            replaceActive();
            // Shake offsets around the current framing: zoom and pan survive
            // it, and settling never resets them.
            const base = { ...state };
            await runTween(
              commandContext.signal,
              readNumber(args, 'durationMs') ?? defaultDuration,
              linear,
              (progress) => {
                // Linear decay envelope, random direction each tick.
                const decay = 1 - progress;
                return {
                  scale: base.scale,
                  x: base.x + (Math.random() * 2 - 1) * intensity * decay,
                  y: base.y + (Math.random() * 2 - 1) * intensity * decay,
                };
              },
              () => commit({ ...base }),
              () => commit({ ...base }),
            );
          },
          CAMERA_COMMAND_METADATA['camera.shake'],
        ),
      );

      context.track(
        context.commands.register(
          'camera.zoom',
          async (raw, commandContext) => {
            const args = asArgs(raw);
            const scale = readNumber(args, 'scale') ?? 1.15;
            const focusX = readNumber(args, 'x');
            const focusY = readNumber(args, 'y');
            await tweenTo(
              commandContext.signal,
              readNumber(args, 'durationMs') ?? defaultDuration,
              () => {
                if (focusX === undefined && focusY === undefined) {
                  return { scale, x: state.x, y: state.y };
                }
                // Focus semantics: x/y (design px relative to the stage
                // centre) end up centred after the zoom. With the transform
                // origin at the centre a point r maps to r*scale + t, so
                // centring r means t = -r*scale.
                const fx = focusX ?? 0;
                const fy = focusY ?? 0;
                return { scale, x: -fx * scale, y: -fy * scale };
              },
            );
          },
          CAMERA_COMMAND_METADATA['camera.zoom'],
        ),
      );

      context.track(
        context.commands.register(
          'camera.pan',
          async (raw, commandContext) => {
            const args = asArgs(raw);
            const dx = readNumber(args, 'dx') ?? 0;
            const dy = readNumber(args, 'dy') ?? 0;
            await tweenTo(
              commandContext.signal,
              readNumber(args, 'durationMs') ?? defaultDuration,
              () => ({ scale: state.scale, x: state.x + dx, y: state.y + dy }),
            );
          },
          CAMERA_COMMAND_METADATA['camera.pan'],
        ),
      );

      context.track(
        context.commands.register(
          'camera.reset',
          async (raw, commandContext) => {
            const durationMs = readNumber(asArgs(raw), 'durationMs') ?? defaultDuration;
            await tweenTo(commandContext.signal, durationMs, () => ({ ...IDENTITY }));
          },
          CAMERA_COMMAND_METADATA['camera.reset'],
        ),
      );

      // A fresh run snaps back to identity; on a restore the framework
      // applies the saved framing through applyStageState instead, so the
      // reset must stay gated on the restore flag.
      context.track(
        context.runtime.on('story:start', (payload) => {
          if (!payload.restore) snapToIdentity();
        }),
      );

      context.track(() => {
        scene.style.transform = '';
        scene.style.transformOrigin = '';
      });
    },

    collectStageState() {
      return collectState?.();
    },

    applyStageState(data) {
      applyState?.(data);
    },
  };
}
