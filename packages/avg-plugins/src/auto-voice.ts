/**
 * auto-voice: automatic voice assignment from speaker rules.
 *
 * A text transformer fills `voice` on every line before the runtime plays
 * it, driven by per-speaker rules:
 * - `voiced: { 'alice': 'voice/alice/{id}' }` — explicit speaker → template
 * - `template: 'voice/{speaker}/{id}'`        — fallback for any voiced speaker
 *
 * `{id}` placeholders are line numbers counted per speaker (deterministic
 * across restores because counting starts at each run's start and restores
 * replay history through `say:show` before their pending line).
 *
 * Known interaction (architecture note): the runtime plays `line.voice`
 * after the say instruction commits and stops voice on advance, so a
 * transformer-assigned voice behaves exactly like a scripted one — no
 * double-play, verified by the runtime test for scripted voices.
 */

import type { DialogueLine, Plugin, TextTransformContext, TextTransformer } from '@rose/plugin-sdk';

export interface AutoVoiceOptions {
  /** Speaker id → URL template. Takes priority over `template`. */
  voiced?: Record<string, string>;
  /** Fallback template for speakers not in `voiced`. */
  template?: string;
  /** Placeholder for the per-speaker line counter. Defaults to `{id}`. */
  idPlaceholder?: string;
  /** Placeholder for the speaker id. Defaults to `{speaker}`. */
  speakerPlaceholder?: string;
}

export function createAutoVoicePlugin(options: AutoVoiceOptions = {}): Plugin {
  const idPlaceholder = options.idPlaceholder ?? '{id}';
  const speakerPlaceholder = options.speakerPlaceholder ?? '{speaker}';
  const voiced = options.voiced ?? {};
  const template = options.template;
  // Per-speaker line counters; reset on story:start (fresh run) but kept on
  // restore so counters line up with already-shown lines.
  const counters = new Map<string, number>();

  const resolve = (line: DialogueLine): string | undefined => {
    const speakerId = line.speakerId;
    if (speakerId === undefined) return undefined;
    const rule = voiced[speakerId] ?? template;
    if (rule === undefined) return undefined;
    const count = (counters.get(speakerId) ?? 0) + 1;
    counters.set(speakerId, count);
    return rule.replaceAll(idPlaceholder, String(count)).replaceAll(speakerPlaceholder, speakerId);
  };

  const transformer: TextTransformer = (line: DialogueLine, _context: TextTransformContext) => {
    // Scripted voice wins: never overwrite an explicit assignment.
    if (line.voice !== undefined || line.speakerId === undefined) return line;
    const voice = resolve(line);
    return voice === undefined ? line : { ...line, voice };
  };

  return {
    id: 'avg.auto-voice',
    order: 62,
    setup(context) {
      context.track(context.textTransforms.register(transformer));
      context.track(
        context.hooks.on('story:start', (payload) => {
          // Fresh runs restart per-speaker counters; restores keep them so
          // the next new line continues after the restored history.
          if (!payload.restore) counters.clear();
        }),
      );
    },
  };
}
