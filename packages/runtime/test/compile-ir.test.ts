import { describe, expect, it } from 'vitest';
import { compileStory } from '../src/script';
import type { CompiledInstruction, SourceCommand, StorySource } from '../src/script';

const base: StorySource = {
  format: 'lp-story-source',
  id: 'ir',
  version: 2,
  title: 'IR',
  entry: 'main',
  scenes: { main: { commands: [] } },
};

function compile(commands: SourceCommand[], extra: Partial<StorySource> = {}) {
  return compileStory({
    ...base,
    ...extra,
    scenes: {
      main: { commands },
      ...extra.scenes,
    },
  });
}

function instructionAt(instructions: CompiledInstruction[], index: number): CompiledInstruction {
  const instruction = instructions[index];
  if (!instruction) throw new Error(`No instruction at ${index}`);
  return instruction;
}

describe('compileStory - IR layout', () => {
  it('keeps metadata and applies the default design size', () => {
    const story = compile([]);
    expect(story.format).toBe('lp-story-ir/1');
    expect(story.id).toBe('ir');
    expect(story.version).toBe(2);
    expect(story.title).toBe('IR');
    expect(story.entry).toBe('main');
    expect(story.design).toEqual({ width: 1920, height: 1080 });
  });

  it('does not emit instructions for labels', () => {
    const story = compile([
      { op: 'say', text: 'before' },
      { op: 'label', name: 'after' },
      { op: 'say', text: 'after' },
    ]);
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    expect(main.instructions).toHaveLength(2);
    expect(main.labels.after).toBe(1);
    expect(instructionAt(main.instructions, 1).op).toBe('say');
  });

  it('flattens if without else into branch + jump', () => {
    const story = compile([
      { op: 'if', cond: { kind: 'lit', value: true }, then: [{ op: 'say', text: 'then' }] },
    ]);
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    const branch = instructionAt(main.instructions, 0);
    const jump = instructionAt(main.instructions, 2);
    expect(branch.op).toBe('branch');
    expect(jump.op).toBe('jump');
    if (branch.op === 'branch' && jump.op === 'jump') {
      expect(branch.elseTarget.pc).toBe(main.instructions.length);
      expect(jump.target.pc).toBe(main.instructions.length);
    }
  });

  it('flattens if/else blocks', () => {
    const story = compile([
      {
        op: 'if',
        cond: { kind: 'lit', value: true },
        then: [{ op: 'say', text: 'then' }],
        else: [{ op: 'say', text: 'else' }],
      },
    ]);
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    const branch = instructionAt(main.instructions, 0);
    const jump = instructionAt(main.instructions, 2);
    if (branch.op === 'branch' && jump.op === 'jump') {
      expect(branch.elseTarget.pc).toBe(3);
      expect(jump.target.pc).toBe(4);
    } else {
      throw new Error('unexpected IR');
    }
    expect(instructionAt(main.instructions, 1)).toMatchObject({ op: 'say', text: 'then' });
    expect(instructionAt(main.instructions, 3)).toMatchObject({ op: 'say', text: 'else' });
  });

  it('inlines choice bodies and patches their end jump', () => {
    const story = compile([
      {
        op: 'choice',
        prompt: 'pick',
        options: [
          { id: 'a', text: 'A', body: [{ op: 'say', text: 'option a' }] },
          { id: 'b', text: 'B', body: [] },
        ],
      },
      { op: 'say', text: 'after' },
    ]);
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    const choice = instructionAt(main.instructions, 0);
    if (choice.op !== 'choice') throw new Error('expected choice');
    expect(choice.endPc).toBe(4);
    expect(choice.options[0]).toMatchObject({ id: 'a', text: 'A', once: false });
    expect(choice.options[1]).toMatchObject({ id: 'b', text: 'B', once: false });
    expect(choice.options[0]?.target).toEqual({ scene: 'main', pc: 1 });
    expect(choice.options[1]?.target).toEqual({ scene: 'main', pc: 3 });
    expect(instructionAt(main.instructions, 2)).toMatchObject({
      op: 'jump',
      target: { scene: 'main', pc: 4 },
    });
    expect(instructionAt(main.instructions, 3)).toMatchObject({
      op: 'jump',
      target: { scene: 'main', pc: 4 },
    });
    expect(instructionAt(main.instructions, 4)).toMatchObject({ op: 'say', text: 'after' });
  });

  it('generates deterministic choice ids when omitted', () => {
    const story = compile([
      {
        op: 'choice',
        options: [
          { text: 'A', body: [] },
          { text: 'B', body: [] },
        ],
      },
    ]);
    const choice = story.scenes.main?.instructions[0];
    if (choice?.op !== 'choice') throw new Error('expected choice');
    expect(choice.options.map((option) => option.id)).toEqual(['main:0:0', 'main:0:1']);
  });

  it('resolves cross-scene scene and label targets', () => {
    const story = compile(
      [
        { op: 'jump', to: 'other' },
        { op: 'call', to: 'other#done' },
        { op: 'jump', to: '#local' },
        { op: 'label', name: 'local' },
      ],
      {
        scenes: {
          other: {
            commands: [
              { op: 'say', text: 'one' },
              { op: 'label', name: 'done' },
              { op: 'say', text: 'two' },
            ],
          },
        },
      },
    );
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    expect(instructionAt(main.instructions, 0)).toMatchObject({
      op: 'jump',
      target: { scene: 'other', pc: 0 },
    });
    expect(instructionAt(main.instructions, 1)).toMatchObject({
      op: 'call',
      target: { scene: 'other', pc: 1 },
    });
    expect(instructionAt(main.instructions, 2)).toMatchObject({
      op: 'jump',
      target: { scene: 'main', pc: 3 },
    });
    expect(story.scenes.other?.labels.done).toBe(1);
  });

  it('allows labels at the end of a scene', () => {
    const story = compile([
      { op: 'jump', to: '#end' },
      { op: 'label', name: 'end' },
    ]);
    const main = story.scenes.main;
    if (!main) throw new Error('missing scene');
    expect(main.labels.end).toBe(1);
    expect(instructionAt(main.instructions, 0)).toMatchObject({
      op: 'jump',
      target: { scene: 'main', pc: 1 },
    });
  });
});

describe('compileStory - values and commands', () => {
  it('clones variables and characters so later source mutations do not leak', () => {
    const source: StorySource = {
      ...base,
      variables: { nested: { value: 1 } },
      characters: { hero: { name: 'Hero', color: '#fff' } },
      scenes: { main: { commands: [] } },
    };
    const story = compileStory(source);
    source.variables = { nested: { value: 2 } };
    source.characters = {};
    expect(story.variables).toEqual({ nested: { value: 1 } });
    expect(story.characters).toEqual({ hero: { name: 'Hero', color: '#fff' } });
  });

  it('compiles built-in audio commands into generic command instructions', () => {
    const story = compile(
      [
        { op: 'audio.bgm', asset: 'theme', fadeMs: 300, loop: false },
        { op: 'audio.se', asset: 'click', volume: 0.5 },
        { op: 'audio.voice', asset: 'voice' },
        { op: 'audio.stop', channel: 'bgm', fadeMs: 100 },
      ],
      { assets: { audio: { theme: 't', click: 'c', voice: 'v' } } },
    );
    const instructions = story.scenes.main?.instructions ?? [];
    expect(instructions[0]).toEqual({
      op: 'command',
      name: 'audio.bgm',
      args: { asset: 'theme', fadeMs: 300, loop: false },
    });
    expect(instructions[1]).toEqual({
      op: 'command',
      name: 'audio.se',
      args: { asset: 'click', volume: 0.5 },
    });
    expect(instructions[2]).toEqual({
      op: 'command',
      name: 'audio.voice',
      args: { asset: 'voice' },
    });
    expect(instructions[3]).toEqual({
      op: 'command',
      name: 'audio.stop',
      args: { channel: 'bgm', fadeMs: 100 },
    });
  });

  it('keeps explicit plugin command args and defaults missing args to null', () => {
    const custom = compileStory(
      {
        ...base,
        scenes: {
          main: {
            commands: [
              { op: 'command', name: 'plugin.effect', args: { strength: 2 } },
              { op: 'command', name: 'plugin.effect' },
            ],
          },
        },
      },
      { customCommands: ['plugin.effect'] },
    );
    expect(custom.scenes.main?.instructions[0]).toEqual({
      op: 'command',
      name: 'plugin.effect',
      args: { strength: 2 },
    });
    expect(custom.scenes.main?.instructions[1]).toEqual({
      op: 'command',
      name: 'plugin.effect',
      args: null,
    });
  });
});

describe('compileStory - fingerprint', () => {
  it('is stable, key-order independent, and sensitive to content', () => {
    const first = compile([{ op: 'say', text: 'hello' }]);
    const second = compile([{ op: 'say', text: 'hello' }]);
    const reordered = compile([{ text: 'hello', op: 'say' } as unknown as SourceCommand]);
    const changed = compile([{ op: 'say', text: 'goodbye' }]);

    expect(first.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(reordered.fingerprint).toBe(first.fingerprint);
    expect(changed.fingerprint).not.toBe(first.fingerprint);
  });
});
