/**
 * minigame-slot plugin tests: the interactive-blocking-point stress test.
 *
 * Verifies the quiz parks the run as a savable pending until a pick lands in
 * vars, that saving and restoring work while the quiz is up, and that a
 * restore re-renders the same quiz.
 *
 * @vitest-environment happy-dom
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness } from '@rose/runtime/testing';
import { LayerStack } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';
import { compileStory } from '@rose/runtime';
import type { Plugin } from '@rose/plugin-sdk';
import { createMinigameSlotPlugin, type QuizSpec } from '../src/minigame-slot';
import { waitFor } from './helpers';

function makeStory(
  commands: Array<Record<string, unknown>>,
  id = 'quiz-story',
): ReturnType<typeof compileStory> {
  return compileStory(
    {
      format: 'lp-story-source',
      id,
      version: 1,
      title: id,
      entry: 'main',
      scenes: { main: { commands: commands as never } },
    },
    { customCommands: ['game.quiz'] },
  );
}

function layerProvider(layers: LayerStack, id: string): Plugin {
  return {
    id,
    order: 1,
    setup(context) {
      context.track(context.services.provide(LayerServiceToken, layers));
    },
  };
}

/** Render spy: records every spec and builds one button per option. */
function recordingRender(renderedSpecs: QuizSpec[]) {
  return (host: HTMLElement, spec: QuizSpec, onPick: (id: string) => void) => {
    renderedSpecs.push(spec);
    host.textContent = '';
    const card = document.createElement('div');
    card.setAttribute('data-lp-ui', 'true');
    for (const option of spec.options) {
      const button = document.createElement('button');
      button.textContent = option.text;
      button.addEventListener('click', () => onPick(option.id));
      card.appendChild(button);
    }
    host.appendChild(card);
    return () => {
      card.remove();
    };
  };
}

describe('minigame-slot', () => {
  it('blocks the run until a pick is made, then stores the answer', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory([
      {
        op: 'command',
        name: 'game.quiz',
        args: {
          question: 'Whose rose is it?',
          into: 'answer',
          options: [
            { id: 'prince', text: 'The prince' },
            { id: 'fox', text: 'The fox' },
          ],
        },
      },
      { op: 'end' },
    ]);
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createMinigameSlotPlugin()],
    });
    await harness.runtime.ready;
    const running = harness.runtime.start();
    await waitFor(() => layers.get('avg-minigame').querySelector('button') !== null);
    // The quiz parks as a pending: the run waits on it like a say or choice.
    expect(harness.runtime.status).toBe('waiting');

    // Click the fox.
    const buttons = [...layers.get('avg-minigame').querySelectorAll('button')];
    const fox = buttons.find((button) => button.textContent === 'The fox');
    fox?.click();

    // Handler resolves, answer lands in vars, run finishes.
    await running;
    expect(harness.runtime.capture().execution.vars['answer']).toBe('fox');
  });

  it('saves mid-quiz and re-renders the same quiz after restore', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory(
      [
        { op: 'say', text: 'before' },
        {
          op: 'command',
          name: 'game.quiz',
          args: {
            question: 'Pick',
            into: 'answer',
            options: [
              { id: 'a', text: 'A' },
              { id: 'b', text: 'B' },
            ],
          },
        },
        { op: 'end' },
      ],
      'quiz-checkpoint',
    );
    const renderedSpecs: QuizSpec[] = [];
    const harness = createTestHarness({
      story,
      plugins: [
        layerProvider(layers, 'lp'),
        createMinigameSlotPlugin({ render: recordingRender(renderedSpecs) }),
      ],
    });
    await harness.runtime.ready;
    const running = harness.runtime.start();
    await waitFor(() => layers.get('avg-minigame').querySelector('button') !== null);

    // Mid-quiz save: interactions are savable pendings, not atomic checkpoints.
    const record = harness.runtime.capture();
    expect(record.execution.pending).toMatchObject({ kind: 'plugin', name: 'game.quiz' });

    // Restoring aborts the current quiz (cleanup runs) and replays it from
    // the snapshot with the same spec.
    await harness.runtime.restore(record);
    await waitFor(() => layers.get('avg-minigame').querySelector('button') !== null);
    expect(renderedSpecs.length).toBe(2);
    expect(renderedSpecs[1]?.question).toBe('Pick');

    layers.get('avg-minigame').querySelector('button')?.click();
    await running;
    expect(harness.runtime.capture().execution.vars['answer']).toBe('a');
  });

  it('cleans up the quiz layer on teardown mid-quiz', async () => {
    const layers = new LayerStack(document.createElement('div'), document.createElement('div'));
    const story = makeStory(
      [
        {
          op: 'command',
          name: 'game.quiz',
          args: { question: 'Q', into: 'answer', options: [{ id: 'a', text: 'A' }] },
        },
        { op: 'end' },
      ],
      'quiz-teardown',
    );
    const harness = createTestHarness({
      story,
      plugins: [layerProvider(layers, 'lp'), createMinigameSlotPlugin()],
    });
    await harness.runtime.ready;
    const running = harness.runtime.start();
    await waitFor(() => layers.get('avg-minigame').querySelector('button') !== null);

    // Destroy mid-quiz: the parked interaction is cancelled, layer removed.
    await harness.runtime.destroy();
    expect(() => layers.get('avg-minigame')).toThrow();
    await running.catch(() => {});
  });
});
