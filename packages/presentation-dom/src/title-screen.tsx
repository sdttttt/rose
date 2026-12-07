/** @jsxImportSource ./dom */

/**
 * Title (start) screen: a configuration-driven landing page that owns the
 * first `runtime.start()` call.
 *
 * The component is deliberately dumb: it renders the spec, hides itself and
 * disables the button on start, and surfaces errors passed back by the
 * host. `bootstrap-web` wires it to the runtime; stories never see it.
 */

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
  // Marked as UI so clicks never reach the story InputRouter.
  const startButton = (
    <button class="lp-start-button" type="button" data-lp-ui="true">
      {spec.startLabel ?? '开始'}
    </button>
  ) as HTMLButtonElement;
  const errorBox = <p class="lp-start-error" hidden />;
  const element = (
    <div class="lp-start-screen">
      <div class="lp-start-inner">
        {spec.eyebrow !== undefined ? <p class="lp-start-eyebrow">{spec.eyebrow}</p> : null}
        <h1 class="lp-start-heading">{spec.heading}</h1>
        {spec.subtitle !== undefined ? <p class="lp-start-subtitle">{spec.subtitle}</p> : null}
        {spec.description !== undefined ? (
          <p class="lp-start-description">{spec.description}</p>
        ) : null}
        {startButton}
        {spec.hint !== undefined ? <p class="lp-start-hint">{spec.hint}</p> : null}
        {errorBox}
      </div>
    </div>
  );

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
