/**
 * minigame-slot: interactive blocking points built on plugin interactions.
 *
 * `game.quiz` renders a question with clickable options on a dedicated
 * interactive layer, parks the handler on a deferred until the player picks
 * one, then stores the answer into a story variable. The command is declared
 * `interact: true`, so the runtime parks it as a savable pending snapshot:
 * saving and restoring stay available while the quiz is up, and a restored
 * save re-renders the same quiz (the handler rebuilds its UI from the same
 * spec). The handler honors the cancellation signal on both click and abort,
 * which keeps `destroy()`/`restore()` from stalling.
 */

import type { JsonValue, Plugin } from '@rose/plugin-sdk';
import { LayerServiceToken } from '@rose/presentation-dom';

export interface QuizOption {
  id: string;
  text: string;
}

export interface QuizSpec {
  question: string;
  options: QuizOption[];
  /** Variable name that receives the picked option id. Required. */
  into: string;
}

export interface MinigameSlotOptions {
  /** Renders the quiz UI. Defaults to a minimal DOM implementation. */
  render?: (host: HTMLElement, spec: QuizSpec, onPick: (id: string) => void) => () => void;
}

/** Default renderer: a simple centered card with buttons. */
function defaultRender(
  host: HTMLElement,
  spec: QuizSpec,
  onPick: (id: string) => void,
): () => void {
  host.textContent = '';
  const card = document.createElement('div');
  card.className = 'lp-quiz-card';
  card.setAttribute('data-lp-ui', 'true');
  const question = document.createElement('p');
  question.className = 'lp-quiz-question';
  question.textContent = spec.question;
  card.appendChild(question);
  for (const option of spec.options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lp-quiz-option';
    button.setAttribute('data-lp-ui', 'true');
    button.textContent = option.text;
    button.addEventListener('click', () => onPick(option.id));
    card.appendChild(button);
  }
  host.appendChild(card);
  return () => {
    card.remove();
  };
}

export function createMinigameSlotPlugin(options: MinigameSlotOptions = {}): Plugin {
  const render = options.render ?? defaultRender;

  function parseSpec(raw: unknown): QuizSpec | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const args = raw as Record<string, JsonValue>;
    if (typeof args['question'] !== 'string' || typeof args['into'] !== 'string') return null;
    if (!Array.isArray(args['options']) || args['options'].length === 0) return null;
    const parsedOptions: QuizOption[] = [];
    for (const entry of args['options']) {
      if (typeof entry !== 'object' || entry === null) continue;
      const record = entry as Record<string, JsonValue>;
      if (typeof record['id'] !== 'string' || typeof record['text'] !== 'string') continue;
      parsedOptions.push({ id: record['id'], text: record['text'] });
    }
    if (parsedOptions.length === 0) return null;
    return { question: args['question'], options: parsedOptions, into: args['into'] };
  }

  return {
    id: 'avg.minigame-slot',
    order: 66,
    requires: [LayerServiceToken],
    setup(context) {
      // Declared as a hard dependency above, so the service always exists.
      const layers = context.services.get(LayerServiceToken);
      const handle = layers.create('avg-minigame', { zIndex: 55, interactive: true });
      context.track(() => handle.remove());

      context.track(
        context.commands.register(
          'game.quiz',
          (raw, commandContext) => {
            const spec = parseSpec(raw);
            if (!spec) {
              context.log.warn('game.quiz: need question, into, and non-empty options');
              return;
            }
            return new Promise<void>((resolve) => {
              let cleanup: (() => void) | null = null;
              // Teardown/stop must release the handler even without a click:
              // the run loop awaits this promise, and a handler that ignores
              // the cancellation signal would stall destroy forever.
              const offAbort = commandContext.signal.onAbort(() => {
                cleanup?.();
                resolve();
              });
              cleanup = render(handle.element, spec, (id) => {
                offAbort();
                commandContext.setVar(spec.into, id);
                resolve();
              });
            });
          },
          {
            summary: 'Renders a quiz and stores the picked option id into a variable.',
            interact: true,
          },
        ),
      );
    },
  };
}
