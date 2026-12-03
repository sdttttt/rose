import { describe, expect, it } from 'vitest';
import { checkStory, compileStory, StoryCompileError } from '../src/script';
import type { StorySource } from '../src/script';

const source: StorySource = {
  format: 'lp-story-source',
  id: 'compile-test',
  version: 1,
  title: 'Compile Test',
  entry: 'main',
  variables: { flag: false },
  scenes: {
    main: {
      commands: [
        { op: 'set', variable: 'flag', value: { kind: 'lit', value: true } },
        { op: 'say', text: 'before' },
        {
          op: 'if',
          cond: { kind: 'var', name: 'flag' },
          then: [{ op: 'say', text: 'then' }],
          else: [{ op: 'say', text: 'else' }],
        },
        { op: 'call', to: 'sub' },
        {
          op: 'choice',
          prompt: 'pick',
          options: [
            {
              id: 'a',
              text: 'A',
              body: [
                {
                  op: 'set',
                  variable: 'flag',
                  value: { kind: 'lit', value: false },
                },
              ],
            },
            {
              id: 'b',
              text: 'B',
              body: [{ op: 'say', text: 'B' }],
            },
          ],
        },
        { op: 'jump', to: '#after' },
        { op: 'label', name: 'after' },
        { op: 'say', text: 'after' },
        { op: 'end' },
      ],
    },
    sub: {
      commands: [{ op: 'say', text: 'sub' }, { op: 'return' }],
    },
  },
};

describe('compileStory', () => {
  it('flattens nested blocks and resolves targets', () => {
    const story = compileStory(source);
    const main = story.scenes.main;
    expect(main).toBeDefined();
    if (!main) return;
    expect(main.labels.after).toBeGreaterThan(0);
    expect(main.instructions.some((instruction) => instruction.op === 'branch')).toBe(true);
    const choice = main.instructions.find((instruction) => instruction.op === 'choice');
    expect(choice).toBeDefined();
    if (choice?.op === 'choice') {
      expect(choice.options).toHaveLength(2);
      expect(choice.endPc).toBeGreaterThan(0);
      expect(choice.options[0]?.target.pc).toBeGreaterThan(0);
    }
    const jump = main.instructions.find(
      (instruction) => instruction.op === 'jump' && instruction.target.scene === 'main',
    );
    expect(jump).toBeDefined();
    expect(story.scenes.sub.labels).toEqual({});
  });

  it('produces a stable fingerprint', () => {
    const first = compileStory(source);
    const second = compileStory(source);
    expect(first.fingerprint).toBe(second.fingerprint);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  });

  it('reports unresolved targets', () => {
    const bad: StorySource = {
      ...source,
      scenes: {
        main: {
          commands: [{ op: 'jump', to: 'missing' }],
        },
      },
    };
    expect(() => compileStory(bad)).toThrow(StoryCompileError);
    const diagnostics = checkStory(bad);
    expect(diagnostics.some((diagnostic) => diagnostic.code === 'E_UNRESOLVED_TARGET')).toBe(true);
  });

  it('reports unknown assets when a manifest is present', () => {
    const bad: StorySource = {
      ...source,
      assets: { images: {} },
      scenes: {
        main: {
          commands: [{ op: 'bg', asset: 'missing' }],
        },
      },
    };
    const diagnostics = checkStory(bad);
    expect(diagnostics.some((diagnostic) => diagnostic.code === 'E_ASSET')).toBe(true);
  });
});
