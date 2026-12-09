/**
 * Shared test helpers for the avg-plugins package.
 */

import { FakePresenter } from '@rose/runtime/testing';
import type { CancellationToken, ChoiceView, DialogueLine, SayOutcome } from '@rose/plugin-sdk';

/** Parks each say until the test resolves it; local copy of runtime's test helper. */
export class ParkPresenter extends FakePresenter {
  pending: { resolve(outcome: SayOutcome): void } | null = null;

  override say(
    line: DialogueLine,
    options?: { token?: CancellationToken; instant?: boolean },
  ): Promise<SayOutcome> {
    this.says.push(line);
    this.sayInstants.push(options?.instant ?? false);
    return new Promise<SayOutcome>((resolve) => {
      this.pending = { resolve };
    });
  }

  override choose(_prompt: string | undefined, options: readonly ChoiceView[]): Promise<string> {
    this.choices.push({ options: [...options] });
    return Promise.resolve(options[0]?.id ?? '');
  }

  resolvePending(): void {
    this.pending?.resolve('advance');
    this.pending = null;
  }
}

/** Polls a predicate on the macrotask queue; throws after ~1s. */
export async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('waitFor timed out');
}
