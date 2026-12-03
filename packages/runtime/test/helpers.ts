import type { CancellationToken, ChoiceView, DialogueLine, SayOutcome } from '@rose/plugin-sdk';
import type { SourceCommand, StorySource } from '../src/script';
import { FakePresenter } from '../src/testing';

export async function waitFor(predicate: () => boolean, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for condition.');
}

export async function waitForAsync(
  predicate: () => Promise<boolean>,
  attempts = 100,
): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for condition.');
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function makeStory(
  id: string,
  commands: SourceCommand[],
  extra: Partial<StorySource> = {},
): StorySource {
  return {
    format: 'lp-story-source',
    id,
    version: 1,
    title: id,
    entry: 'main',
    variables: {},
    ...extra,
    scenes: {
      main: { commands },
      ...extra.scenes,
    },
  };
}

/** Presenter whose say/wait/choose calls stay pending until the test resolves them. */
export class DeferredPresenter extends FakePresenter {
  pendingSay: Deferred<SayOutcome> | null = null;
  pendingChoice: Deferred<string> | null = null;
  pendingWait: Deferred<void> | null = null;
  readonly waitCalls: number[] = [];

  override say(
    line: DialogueLine,
    options?: { token: CancellationToken; instant?: boolean },
  ): Promise<SayOutcome> {
    this.says.push(line);
    this.sayInstants.push(options?.instant ?? false);
    this.pendingSay = deferred<SayOutcome>();
    return this.pendingSay.promise;
  }

  override choose(prompt: string | undefined, options: readonly ChoiceView[]): Promise<string> {
    this.choices.push({
      ...(prompt === undefined ? {} : { prompt }),
      options: [...options],
    });
    this.pendingChoice = deferred<string>();
    return this.pendingChoice.promise;
  }

  override wait(ms: number): Promise<void> {
    this.waitCalls.push(ms);
    this.pendingWait = deferred<void>();
    return this.pendingWait.promise;
  }

  override cancel(): void {
    super.cancel();
    this.pendingSay?.resolve('abort');
    this.pendingChoice?.resolve('');
    this.pendingWait?.resolve();
    this.pendingSay = null;
    this.pendingChoice = null;
    this.pendingWait = null;
  }
}
