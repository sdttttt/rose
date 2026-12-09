/**
 * auto-voice plugin tests.
 *
 * Verifies rule resolution, scripted-voice priority, and counter behavior
 * across fresh runs and restores — through the real transformer pipeline.
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness, FakePresenter } from '@rose/runtime/testing';
import { compileStory } from '@rose/runtime';
import { createAutoVoicePlugin } from '../src/auto-voice';

function makeStory(
  commands: Array<Record<string, unknown>>,
  id = 'voice',
): ReturnType<typeof compileStory> {
  return compileStory({
    format: 'lp-story-source',
    id,
    version: 1,
    title: id,
    entry: 'main',
    characters: {
      alice: { name: 'Alice' },
      bob: { name: 'Bob' },
    },
    scenes: { main: { commands: commands as never } },
  });
}

describe('auto-voice', () => {
  it('fills voice from explicit speaker rules with per-speaker counters', async () => {
    const plugin = createAutoVoicePlugin({
      voiced: { alice: 'va/{id}.ogg', bob: 'vb/{id}.ogg' },
    });
    const story = makeStory([
      { op: 'say', text: 'one', speaker: 'alice' },
      { op: 'say', text: 'two', speaker: 'bob' },
      { op: 'say', text: 'three', speaker: 'alice' },
    ]);
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    const lines = (harness.presenter as FakePresenter).says;
    expect(lines.map((line) => line.voice)).toEqual(['va/1.ogg', 'vb/1.ogg', 'va/2.ogg']);
  });

  it('never overwrites a scripted voice', async () => {
    const plugin = createAutoVoicePlugin({ voiced: { alice: 'auto/{id}.ogg' } });
    const story = makeStory([
      { op: 'say', text: 'scripted', speaker: 'alice', voice: 'real/take3.ogg' },
      { op: 'say', text: 'auto', speaker: 'alice' },
    ]);
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    const lines = (harness.presenter as FakePresenter).says;
    expect(lines[0]?.voice).toBe('real/take3.ogg');
    // The scripted line did not consume a counter slot.
    expect(lines[1]?.voice).toBe('auto/1.ogg');
  });

  it('falls back to the shared template for unlisted voiced speakers', async () => {
    const plugin = createAutoVoicePlugin({ template: 'voice/{speaker}/{id}.ogg' });
    const story = makeStory([
      { op: 'say', text: 'hey', speaker: 'bob' },
      { op: 'say', text: 'narration' },
    ]);
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    const lines = (harness.presenter as FakePresenter).says;
    expect(lines[0]?.voice).toBe('voice/bob/1.ogg');
    // No speakerId → no voice.
    expect(lines[1]?.voice).toBeUndefined();
  });

  it('restarts counters on a fresh run', async () => {
    const plugin = createAutoVoicePlugin({ voiced: { alice: 'a/{id}.ogg' } });
    const story = makeStory([{ op: 'say', text: 'x', speaker: 'alice' }]);
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    await harness.runtime.start();
    const lines = (harness.presenter as FakePresenter).says;
    expect(lines.map((line) => line.voice)).toEqual(['a/1.ogg', 'a/1.ogg']);
  });
});
