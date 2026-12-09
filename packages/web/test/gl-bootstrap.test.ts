import { afterEach, describe, expect, it } from 'vitest';
import { FakeAudio, FakeClock, MemoryStorage } from '@rose/runtime/testing';
import { DomPresentation } from '@rose/presentation-dom';
import { createGlPresentationFactory, GlStage, type Loaded } from '@rose/presentation-gl';
import { MockGl } from '@rose/presentation-gl/testing';
import { createWebRuntime, defineStory } from '../src';

const glStory = defineStory({
  format: 'lp-story-source',
  id: 'bootstrap-gl',
  version: 1,
  title: 'Bootstrap GL',
  entry: 'main',
  scenes: {
    main: {
      commands: [
        { op: 'bg', asset: 'bg1', transition: { type: 'none' } },
        { op: 'say', text: 'stage ready' },
        { op: 'fade', to: 'cover', durationMs: 0 },
        { op: 'end' },
      ],
    },
  },
});

const glThrowStory = defineStory({
  format: 'lp-story-source',
  id: 'bootstrap-gl-throw',
  version: 1,
  title: 'Bootstrap GL Throw',
  entry: 'main',
  scenes: {
    main: {
      commands: [{ op: 'say', text: 'never starts' }, { op: 'end' }],
    },
  },
});

const assets = {
  url(assetId: string): string {
    return `fake://${assetId}`;
  },
};

const IMAGE = { source: {}, width: 800, height: 600 } satisfies Loaded;

function createRoot(): HTMLElement {
  const root = document.createElement('div');
  document.body.appendChild(root);
  return root;
}

async function waitFor(predicate: () => boolean, attempts = 100): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for condition.');
}

function pointer(target: EventTarget): void {
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
  target.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('createWebRuntime with a GL presentation', () => {
  it('runs a story through a WebGL-backed stage and cleans up on destroy', async () => {
    const root = createRoot();
    const mock = new MockGl() as unknown as WebGL2RenderingContext & MockGl;
    const waiters = new Map<string, (image: Loaded | null) => void>();
    const loadImage = (url: string): Promise<Loaded | null> =>
      new Promise((resolve) => {
        waiters.set(url, resolve);
      });
    const resolveImage = (url: string, image: Loaded | null): void => {
      waiters.get(url)?.(image);
    };

    const runtime = createWebRuntime({
      root,
      story: glStory,
      clock: new FakeClock(),
      storage: new MemoryStorage(),
      audio: new FakeAudio(),
      assets,
      presentation: (options) =>
        new DomPresentation({
          ...options,
          stageFactory: (deps) =>
            new GlStage({
              ...deps,
              canvas: document.createElement('canvas'),
              gl: mock,
              loadImage,
            }),
        }),
    });

    expect(root.querySelector('canvas')).not.toBeNull();

    const running = runtime.start();
    await waitFor(() => {
      resolveImage('fake://bg1', IMAGE);
      const dialogue = root.querySelector<HTMLElement>('.lp-dialogue');
      return dialogue !== null && !dialogue.hidden;
    });

    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');
    pointer(viewport);
    await waitFor(() => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'stage ready');
    pointer(viewport);
    await running;

    expect(runtime.status).toBe('finished');
    // The GL stage produces the same semantic snapshots as the DOM stage.
    expect(runtime.capture().stage.background).toEqual({ assetId: 'bg1' });
    // The fade covered the stage and blocks input.
    const transition = root.querySelector<HTMLElement>('.lp-transition');
    expect(transition?.style.opacity).toBe('1');

    await runtime.destroy();
    expect(runtime.status).toBe('destroyed');
    expect(root.querySelector('canvas')).toBeNull();
  });

  it('fails loudly when the GL presentation is chosen without WebGL2', async () => {
    const root = createRoot();

    // happy-dom cannot create a WebGL2 context. The GL presentation is an
    // explicit choice with no silent downgrade: createWebRuntime throws
    // GlUnavailableError before any story starts.
    const GlUnavailableError = (await import('@rose/presentation-gl')).GlUnavailableError;
    expect(() =>
      createWebRuntime({
        root,
        story: glThrowStory,
        clock: new FakeClock(),
        storage: new MemoryStorage(),
        audio: new FakeAudio(),
        presentation: createGlPresentationFactory(),
      }),
    ).toThrow(GlUnavailableError);
    expect(root.querySelector('canvas')).toBeNull();
  });

  it('hosts can catch the GL failure and retry with the default presentation', async () => {
    const root = createRoot();

    let presentation;
    try {
      presentation = createGlPresentationFactory();
    } catch {
      // Never thrown at factory-creation time; the probe runs inside.
    }
    let runtime;
    try {
      runtime = createWebRuntime({
        root,
        story: glThrowStory,
        clock: new FakeClock(),
        storage: new MemoryStorage(),
        audio: new FakeAudio(),
        presentation: presentation ?? createGlPresentationFactory(),
      });
    } catch (error) {
      // Assembly-site fallback: rebuild with the default DOM presentation.
      runtime = createWebRuntime({
        root,
        story: glThrowStory,
        clock: new FakeClock(),
        storage: new MemoryStorage(),
        audio: new FakeAudio(),
      });
      expect((error as Error).name).toBe('GlUnavailableError');
    }

    const running = runtime.start();
    await waitFor(() => {
      const dialogue = root.querySelector<HTMLElement>('.lp-dialogue');
      return dialogue !== null && !dialogue.hidden;
    });
    const viewport = root.querySelector<HTMLElement>('.lp-viewport');
    if (!viewport) throw new Error('missing viewport');
    pointer(viewport);
    await waitFor(
      () => root.querySelector<HTMLElement>('.lp-text')?.textContent === 'never starts',
    );
    pointer(viewport);
    await running;

    expect(runtime.status).toBe('finished');
    expect(runtime.capture().stage.background).toBeNull();
    await runtime.destroy();
    expect(runtime.status).toBe('destroyed');
    expect(root.querySelector('canvas')).toBeNull();
  });
});
