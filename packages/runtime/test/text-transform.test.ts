/**
 * Text transformer pipeline tests.
 *
 * Transformers run inside the `say` instruction, before the line becomes
 * pending, so the presenter, `say:show` hooks, history, and saves all see
 * the transformed text.
 */

import { describe, expect, it } from 'vitest';
import type { DialogueLine, Plugin } from '@rose/plugin-sdk';
import { createTextTransformRegistry } from '@rose/plugin-sdk';
import { createTestHarness, FakePresenter } from '../src/testing';
import { makeStory, waitFor } from './helpers';

describe('text transform pipeline', () => {
  it('applies transformers in registration order before the presenter sees the line', async () => {
    const plugin: Plugin = {
      id: 'text-plugin',
      setup(context) {
        context.track(
          context.textTransforms.register((line) => ({
            ...line,
            text: `[${line.text}`,
          })),
        );
        context.track(
          context.textTransforms.register((line) => ({
            ...line,
            text: `${line.text}]`,
          })),
        );
      },
    };
    const harness = createTestHarness({
      story: makeStory('transforms', [{ op: 'say', text: 'hello' }, { op: 'end' }]),
      plugins: [plugin],
    });
    await harness.runtime.start();
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual(['[hello]']);
  });

  it('passes scene context and read-only vars to transformers', async () => {
    let seenContext: { sceneId: string; pc: number; playerName: unknown } | null = null;
    const plugin: Plugin = {
      id: 'context-plugin',
      setup(context) {
        context.track(
          context.textTransforms.register((line, transformContext) => {
            seenContext = {
              sceneId: transformContext.sceneId,
              pc: transformContext.pc,
              playerName: transformContext.vars.playerName,
            };
            const name = transformContext.vars.playerName;
            if (typeof name !== 'string') return line;
            return { ...line, text: line.text.replaceAll('{name}', name) };
          }),
        );
      },
    };
    const story = makeStory('transform-context', [
      { op: 'set', variable: 'playerName', value: { kind: 'lit', value: 'Robin' } },
      { op: 'say', text: 'Hi {name}!' },
      { op: 'end' },
    ]);
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    expect(seenContext).toEqual({ sceneId: 'main', pc: 2, playerName: 'Robin' });
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual([
      'Hi Robin!',
    ]);
  });

  it('keeps history and saves consistent with transformed text', async () => {
    const plugin: Plugin = {
      id: 'upper-plugin',
      setup(context) {
        context.track(
          context.textTransforms.register((line) => ({ ...line, text: line.text.toUpperCase() })),
        );
      },
    };
    const harness = createTestHarness({
      story: makeStory('transform-history', [{ op: 'say', text: 'quiet' }, { op: 'end' }]),
      plugins: [plugin],
    });
    const events: Array<{ text: unknown }> = [];
    harness.runtime.on('say:show', (payload) => events.push({ text: payload.text }));
    await harness.runtime.start();
    const record = harness.runtime.capture();
    expect(events).toEqual([{ text: 'QUIET' }]);
    expect(record.execution.pending).toBeNull();
    expect(record.pluginData).toBeDefined();
  });

  it('skips failing transformers and non-object returns without breaking the run', async () => {
    const plugin: Plugin = {
      id: 'sloppy-plugin',
      setup(context) {
        context.track(
          context.textTransforms.register(() => {
            throw new Error('boom');
          }),
        );
        context.track(
          // Cast: simulating a badly written transformer.
          context.textTransforms.register((() => 'not a line') as never),
        );
        context.track(
          context.textTransforms.register((line) => ({ ...line, text: `${line.text}!` })),
        );
      },
    };
    const harness = createTestHarness({
      story: makeStory('sloppy', [{ op: 'say', text: 'still works' }, { op: 'end' }]),
      plugins: [plugin],
    });
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual([
      'still works!',
    ]);
  });

  it('unregisters transformers and restores lines without them', async () => {
    let off: (() => void) | null = null;
    const plugin: Plugin = {
      id: 'toggle-plugin',
      setup(context) {
        off = context.textTransforms.register((line) => ({ ...line, text: 'replaced' }));
      },
    };
    const harness = createTestHarness({
      story: makeStory(
        'toggle',
        [
          { op: 'say', text: 'first' },
          { op: 'label', name: 'again' },
          { op: 'say', text: 'second' },
        ],
        {},
      ),
      plugins: [plugin],
    });
    const presenter = harness.presenter as FakePresenter;
    presenter.say = (line: DialogueLine) => {
      presenter.says.push(line);
      if (presenter.says.length === 1) off?.();
      return Promise.resolve('advance');
    };
    await harness.runtime.start();
    expect(presenter.says.map((line) => line.text)).toEqual(['replaced', 'second']);
  });

  it('waits for pending says before transformers of the next line run', async () => {
    const order: string[] = [];
    const plugin: Plugin = {
      id: 'order-plugin',
      setup(context) {
        context.track(
          context.textTransforms.register((line) => {
            order.push(`transform:${line.text}`);
            return line;
          }),
        );
      },
    };
    const presenter = new (await import('../src/testing')).FakePresenter();
    const originalSay = presenter.say.bind(presenter);
    presenter.say = (line, options) => {
      order.push(`present:${line.text}`);
      return originalSay(line, options);
    };
    const harness = createTestHarness({
      story: makeStory('order', [
        { op: 'say', text: 'a' },
        { op: 'say', text: 'b' },
        { op: 'end' },
      ]),
      plugins: [plugin],
      presenter,
    });
    await harness.runtime.start();
    expect(order).toEqual(['transform:a', 'present:a', 'transform:b', 'present:b']);
    void waitFor;
  });
});

describe('cascade text transformers', () => {
  it('wraps the rest of the pipeline through next()', async () => {
    const plugin: Plugin = {
      id: 'cascade-plugin',
      setup(context) {
        // First registered cascade transformer is the outermost wrapper.
        context.textTransforms.cascade((line, _context, next) => {
          const inner = next({ ...line, text: `${line.text}!` });
          return { ...inner, text: `<<${inner.text}>>` };
        });
        context.textTransforms.register((line) => ({ ...line, text: line.text.toUpperCase() }));
      },
    };
    const harness = createTestHarness({
      story: makeStory('cascade', [{ op: 'say', text: 'hello' }, { op: 'end' }]),
      plugins: [plugin],
    });
    await harness.runtime.start();
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual([
      '<<HELLO!>>',
    ]);
  });

  it('short-circuits later transformers by skipping next()', async () => {
    const plugin: Plugin = {
      id: 'gate-plugin',
      setup(context) {
        context.textTransforms.cascade((line, _context, next) =>
          line.text.startsWith('raw:') ? line : next(line),
        );
        context.textTransforms.register((line) => ({ ...line, text: 'replaced' }));
      },
    };
    const harness = createTestHarness({
      story: makeStory('cascade-gate', [
        { op: 'say', text: 'raw:verbatim' },
        { op: 'say', text: 'normal' },
        { op: 'end' },
      ]),
      plugins: [plugin],
    });
    await harness.runtime.start();
    expect((harness.presenter as FakePresenter).says.map((line) => line.text)).toEqual([
      'raw:verbatim',
      'replaced',
    ]);
  });

  it('logs failing cascade transformers and continues with their input', () => {
    const errors: unknown[][] = [];
    const registry = createTextTransformRegistry((error) => errors.push([error]));
    registry.cascade((line, _context, next) => {
      if (line.text === 'boom') throw new Error('cascade failed');
      return next({ ...line, text: `${line.text}-a` });
    });
    registry.register((line) => ({ ...line, text: `${line.text}-b` }));
    const line: DialogueLine = { text: 'boom' };
    expect(registry.apply(line, { sceneId: 's', pc: 0, vars: {} }).text).toBe('boom-b');
    expect(errors).toHaveLength(1);
    const ok: DialogueLine = { text: 'fine' };
    expect(registry.apply(ok, { sceneId: 's', pc: 0, vars: {} }).text).toBe('fine-a-b');
  });

  it('treats invalid cascade results as no-ops', () => {
    const registry = createTextTransformRegistry();
    // Cast: simulating a badly written transformer.
    registry.cascade((() => 'not a line') as never);
    registry.register((line) => ({ ...line, text: `${line.text}!` }));
    const line: DialogueLine = { text: 'kept' };
    expect(registry.apply(line, { sceneId: 's', pc: 0, vars: {} }).text).toBe('kept!');
  });
});
