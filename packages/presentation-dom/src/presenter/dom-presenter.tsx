/** @jsxImportSource ../dom */

/**
 * DOM presenter for dialogue, choices, and waits.
 *
 * Runtime status flips to `waiting` while a say/choice is pending. The
 * presenter resolves each request on input, auto/skip timers, or abort.
 * Structure is built with the in-repo JSX runtime; the typewriter keeps
 * updating text nodes directly.
 */

import type {
  CancellationToken,
  ChoiceView,
  Clock,
  DialogueLine,
  PresenterPort,
  SayOutcome,
} from '@rose/plugin-sdk';
import { clear } from '../dom/dom';
import { InputRouter, type AdvanceInput } from '../input/router';
import type { LayerService } from '@rose/presentation-core';
import { Typewriter } from './typewriter';

export interface PresentationPreferences {
  textSpeed: number;
  autoDelayMs: number;
}

export interface DomPresenterOptions {
  layers: LayerService;
  clock: Clock;
  root: HTMLElement;
  getPreferences?: () => PresentationPreferences;
  /**
   * Consults interaction policies before acting (wired to `runtime.bail` by
   * the web bootstrap). Absent means every policy passes.
   */
  bail?: (event: string, payload: unknown) => unknown;
}

interface ActiveSay {
  token: CancellationToken;
  resolve: (outcome: SayOutcome) => void;
  offAbort: () => void;
  typingDone: boolean;
  settled: boolean;
  /** False when a skip-line policy spared this line from skip mode. */
  allowSkip: boolean;
  speakerId?: string;
  autoTimer: number | null;
  skipTimer: number | null;
}

interface ActiveChoice {
  resolve: (id: string) => void;
  offAbort: () => void;
  settled: boolean;
  keydown: (event: KeyboardEvent) => void;
}

const DEFAULT_PREFERENCES: PresentationPreferences = {
  textSpeed: 36,
  autoDelayMs: 900,
};

export class DomPresenter implements PresenterPort {
  // Only one say or choice can be active at a time.
  private readonly dialogue: HTMLDivElement;
  private readonly nameplate: HTMLDivElement;
  private readonly text: HTMLDivElement;
  private readonly indicator: HTMLSpanElement;
  private readonly choices: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly typewriter: Typewriter;
  private readonly input: InputRouter;
  private modes = { auto: false, skip: false };
  private activeSay: ActiveSay | null = null;
  private activeChoice: ActiveChoice | null = null;

  constructor(private readonly options: DomPresenterOptions) {
    const textLayer = options.layers.get('text');
    const choiceLayer = options.layers.get('choices');

    this.dialogue = (<div class="lp-dialogue" role="log" hidden />) as HTMLDivElement;
    this.nameplate = (<div class="lp-nameplate" hidden />) as HTMLDivElement;
    this.text = (<div class="lp-text" aria-live="off" />) as HTMLDivElement;
    this.indicator = (<span class="lp-indicator">▼</span>) as HTMLSpanElement;

    this.dialogue.append(this.nameplate, this.text, this.indicator);
    textLayer.appendChild(this.dialogue);

    this.choices = (<div class="lp-choices" data-lp-ui="true" hidden />) as HTMLDivElement;
    this.prompt = (<div class="lp-choice-prompt" data-lp-ui="true" hidden />) as HTMLDivElement;
    choiceLayer.appendChild(this.prompt);
    choiceLayer.appendChild(this.choices);

    this.typewriter = new Typewriter(options.clock);
    this.input = new InputRouter({
      root: options.root,
      onAdvance: (input) => this.advance(input),
    });
  }

  /** Shows a line and resolves when the player advances or a timer fires. */
  say(
    line: DialogueLine,
    options: { token: CancellationToken; instant?: boolean; allowSkip?: boolean },
  ): Promise<SayOutcome> {
    this.finishSay('abort');
    this.dialogue.hidden = false;
    this.text.textContent = '';
    this.indicator.hidden = true;
    if (line.speakerName) {
      this.nameplate.textContent = line.speakerName;
      this.nameplate.style.color = line.speakerColor ?? '';
      this.nameplate.hidden = false;
    } else {
      this.nameplate.textContent = '';
      this.nameplate.hidden = true;
    }

    const preferences = this.options.getPreferences?.() ?? DEFAULT_PREFERENCES;
    return new Promise<SayOutcome>((resolve) => {
      const active: ActiveSay = {
        token: options.token,
        resolve,
        offAbort: () => {},
        typingDone: false,
        settled: false,
        allowSkip: options.allowSkip !== false,
        ...(line.speakerId === undefined ? {} : { speakerId: line.speakerId }),
        autoTimer: null,
        skipTimer: null,
      };
      this.activeSay = active;
      active.offAbort = options.token.onAbort(() => this.finishSay('abort'));

      this.typewriter.play(line.text, preferences.textSpeed, options.instant ?? false, {
        onUpdate: (text, complete) => {
          this.text.textContent = text;
          this.indicator.hidden = !complete;
        },
        onComplete: () => {
          active.typingDone = true;
          this.schedule(active);
        },
      });

      if (this.modes.skip && active.allowSkip) {
        this.typewriter.completeNow();
      }
    });
  }

  /** Renders options and resolves with the selected option id. */
  choose(
    prompt: string | undefined,
    options: readonly ChoiceView[],
    settings: { token: CancellationToken },
  ): Promise<string> {
    this.finishChoice('');
    clear(this.choices);
    if (prompt) {
      this.prompt.textContent = prompt;
      this.prompt.hidden = false;
    } else {
      this.prompt.textContent = '';
      this.prompt.hidden = true;
    }
    this.choices.hidden = false;

    return new Promise<string>((resolve) => {
      const keydown = (event: KeyboardEvent): void => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const buttons = [...this.choices.querySelectorAll<HTMLButtonElement>('button')];
        if (buttons.length === 0) return;
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const next = (current + delta + buttons.length) % buttons.length;
        buttons[next]?.focus();
      };

      const active: ActiveChoice = {
        resolve,
        offAbort: () => {},
        settled: false,
        keydown,
      };
      this.activeChoice = active;
      active.offAbort = settings.token.onAbort(() => this.finishChoice(''));

      for (const option of options) {
        this.choices.appendChild(
          <button
            class="lp-choice"
            type="button"
            data-lp-ui="true"
            onClick={() => this.finishChoice(option.id)}
          >
            {option.text}
          </button>,
        );
      }
      this.choices.addEventListener('keydown', keydown);
      this.choices.querySelector<HTMLButtonElement>('button')?.focus();
    });
  }

  /** Resolves after the delay, or immediately when the token aborts. */
  wait(ms: number, token: CancellationToken): Promise<void> {
    return new Promise<void>((resolve) => {
      if (ms <= 0 || token.aborted) {
        resolve();
        return;
      }
      let settled = false;
      let timer = 0;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        this.options.clock.clearTimeout(timer);
        off();
        resolve();
      };
      const off = token.onAbort(finish);
      timer = this.options.clock.setTimeout(finish, ms);
    });
  }

  setModes(modes: { auto: boolean; skip: boolean }): void {
    this.modes = { ...modes };
    const active = this.activeSay;
    if (!active) return;
    if (modes.skip && active.allowSkip) {
      this.typewriter.completeNow();
    }
    if (active.typingDone) this.schedule(active);
    else if (!modes.auto && !modes.skip) this.clearTimers(active);
  }

  setInputEnabled(enabled: boolean): void {
    this.input.setEnabled(enabled);
  }

  cancel(): void {
    this.typewriter.cancel();
    this.finishSay('abort');
    this.finishChoice('');
    this.indicator.hidden = true;
  }

  dispose(): void {
    this.cancel();
    this.input.dispose();
    this.dialogue.remove();
    this.prompt.remove();
    this.choices.remove();
  }

  /**
   * First click finishes typing; the next click advances the line. Only the
   * real advance consults `policy:advance` — completing the typewriter must
   * always feel responsive, and a veto there would read as a dead click.
   */
  private advance(input: AdvanceInput): void {
    if (this.activeChoice) return;
    const active = this.activeSay;
    if (!active || active.settled) return;
    if (!active.typingDone) {
      this.typewriter.completeNow();
      return;
    }
    const verdict = this.options.bail?.('policy:advance', {
      source: input.source,
      ...(input.x === undefined ? {} : { x: input.x }),
      ...(input.y === undefined ? {} : { y: input.y }),
      ...(active.speakerId === undefined ? {} : { speakerId: active.speakerId }),
    });
    if (verdict === false) return;
    this.finishSay('advance');
  }

  /** Starts the skip/auto timer once the line has finished typing. */
  private schedule(active: ActiveSay): void {
    if (active.settled || !active.typingDone) return;
    this.clearTimers(active);
    if (this.modes.skip && active.allowSkip) {
      active.skipTimer = this.options.clock.setTimeout(() => {
        this.finishSay('skip');
      }, 40);
      return;
    }
    // A skip-vetoed line waits for input even in skip mode; auto pacing only
    // applies when skip is off entirely.
    if (!this.modes.skip && this.modes.auto) {
      const preferences = this.options.getPreferences?.() ?? DEFAULT_PREFERENCES;
      active.autoTimer = this.options.clock.setTimeout(() => {
        this.finishSay('auto');
      }, preferences.autoDelayMs);
    }
  }

  /** Settles the promise exactly once, whichever path wins the race. */
  private finishSay(outcome: SayOutcome): void {
    const active = this.activeSay;
    if (!active || active.settled) return;
    active.settled = true;
    this.clearTimers(active);
    active.offAbort();
    this.activeSay = null;
    this.indicator.hidden = true;
    if (outcome === 'abort') this.typewriter.cancel();
    active.resolve(outcome);
  }

  private finishChoice(id: string): void {
    const active = this.activeChoice;
    if (!active || active.settled) return;
    active.settled = true;
    active.offAbort();
    this.choices.removeEventListener('keydown', active.keydown);
    this.activeChoice = null;
    clear(this.choices);
    this.choices.hidden = true;
    this.prompt.hidden = true;
    active.resolve(id);
  }

  private clearTimers(active: ActiveSay): void {
    if (active.autoTimer !== null) {
      this.options.clock.clearTimeout(active.autoTimer);
      active.autoTimer = null;
    }
    if (active.skipTimer !== null) {
      this.options.clock.clearTimeout(active.skipTimer);
      active.skipTimer = null;
    }
  }
}
