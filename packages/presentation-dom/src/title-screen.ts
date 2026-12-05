/**
 * Title (start) screen: a configuration-driven landing page that owns the
 * first `runtime.start()` call.
 *
 * The component is deliberately dumb: it renders the spec, hides itself and
 * disables the button on start, and surfaces errors passed back by the
 * host. `bootstrap-web` wires it to the runtime; stories never see it.
 */

import { el } from './dom/dom';

export interface TitleScreenSpec {
  eyebrow?: string;
  heading: string;
  subtitle?: string;
  description?: string;
  /** Button label. Defaults to "开始". */
  startLabel?: string;
  /** Usage hint rendered below the button. */
  hint?: string;
}

export interface TitleScreenHandle {
  readonly element: HTMLElement;
  /** Shows the screen again and re-arms the start button (e.g. after an error). */
  show(): void;
  hide(): void;
  /** Renders a user-facing error message and reveals it. */
  showError(message: string): void;
  clearError(): void;
  dispose(): void;
}

export interface TitleScreenOptions {
  /** Called once per click; the host hides the screen and starts the runtime. */
  onStart: () => void;
}

/** Creates the title screen DOM and wires the start button. */
export function createTitleScreen(
  spec: TitleScreenSpec,
  options: TitleScreenOptions,
): TitleScreenHandle {
  const element = el('div', { className: 'lp-start-screen' });
  const inner = el('div', { className: 'lp-start-inner' });
  if (spec.eyebrow !== undefined) {
    inner.append(el('p', { className: 'lp-start-eyebrow', text: spec.eyebrow }));
  }
  inner.append(el('h1', { className: 'lp-start-heading', text: spec.heading }));
  if (spec.subtitle !== undefined) {
    inner.append(el('p', { className: 'lp-start-subtitle', text: spec.subtitle }));
  }
  if (spec.description !== undefined) {
    inner.append(el('p', { className: 'lp-start-description', text: spec.description }));
  }

  const startButton = el('button', {
    className: 'lp-start-button',
    text: spec.startLabel ?? '开始',
    // Marked as UI so clicks never reach the story InputRouter.
    dataset: { lpUi: 'true' },
    attrs: { type: 'button' },
  });
  const errorBox = el('p', { className: 'lp-start-error' });
  errorBox.hidden = true;
  inner.append(startButton);
  if (spec.hint !== undefined) {
    inner.append(el('p', { className: 'lp-start-hint', text: spec.hint }));
  }
  inner.append(errorBox);
  element.appendChild(inner);

  let armed = true;
  startButton.addEventListener('click', () => {
    if (!armed) return;
    armed = false;
    startButton.disabled = true;
    element.hidden = true;
    options.onStart();
  });

  const clearError = (): void => {
    errorBox.hidden = true;
    errorBox.textContent = '';
  };

  return {
    element,
    show() {
      // Keeps any previous error visible so the user can read it; the host
      // clears it explicitly when a new attempt begins.
      armed = true;
      startButton.disabled = false;
      element.hidden = false;
    },
    hide() {
      element.hidden = true;
    },
    showError(message: string) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    },
    clearError,
    dispose() {
      element.remove();
    },
  };
}
