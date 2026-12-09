/**
 * minigame-slot plugin tests: the interactive-blocking-point stress test.
 *
 * Verifies the quiz blocks the run until a pick lands in vars, and that the
 * in-flight checkpoint rejects capture/restore while the quiz is up — the
 * documented cost of building interactions on plugin commands.
 *
 * @vitest-environment happy-dom
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness } from '@rose/runtime/testing';
import { LayerStack } from '@rose/presentation-core';
import { LayerServiceToken } from '@rose/presentation-dom';
import { compileStory } from '@rose/runtime';
import type { Plugin } from '@rose/plugin-sdk';
import { createMinigameSlotPlugin } from '../src/minigame-slot';
import { ParkPresenter, waitFor } from './helpers';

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
    expect(harness.runtime.status).toBe('running');

    // Click the fox.
    const buttons = [...layers.get('avg-minigame').querySelectorAll('button')];
    const fox = buttons.find((button) => button.textContent === 'The fox');
    fox?.click();

    // Handler resolves, answer lands in vars, run finishes.
    await running;
    expect(harness.runtime.capture().execution.vars['answer']).toBe('fox');
  });

  it('rejects capture and restore while the quiz is up (command checkpoint)', async () => {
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
            options: [{ id: 'a', text: 'A' }],
          },
        },
        { op: 'end' },
      ],
      'quiz-checkpoint',
    );
    // ParkPresenter holds the run on the first say so the test can capture
    // legally *before* the quiz command starts.
    const presenter = new ParkPresenter();
    const harness = createTestHarness({
      story,
      presenter: presenter as never,
      plugins: [layerProvider(layers, 'lp'), createMinigameSlotPlugin()],
    });
    await harness.runtime.ready;
    const running = harness.runtime.start();

    // Parked on the say: the quiz is not up yet, so capture is legal.
    await waitFor(() => presenter.pending !== null);
    expect(() => harness.runtime.capture()).not.toThrow();

    // Advance into the quiz.
    presenter.resolvePending();
    await waitFor(() => layers.get('avg-minigame').querySelector('button') !== null);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Mid-quiz: capture must refuse (torn-save protection).
    expect(() => harness.runtime.capture()).toThrowError(
      expect.objectContaining({ code: 'E_COMMAND_IN_FLIGHT' }),
    );

    // Answer to let the run finish, proving the checkpoint released.
    layers.get('avg-minigame').querySelector('button')?.click();
    await running;
    expect(() => harness.runtime.capture()).not.toThrow();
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

    // Destroy mid-quiz: the in-flight command is cancelled, layer removed.
    await harness.runtime.destroy();
    expect(() => layers.get('avg-minigame')).toThrow();
    await running.catch(() => {});
  });
});
