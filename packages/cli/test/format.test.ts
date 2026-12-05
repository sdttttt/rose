import { describe, expect, it } from 'vitest';
import { describeStoryPath, formatProjectDiagnostic, formatStoryDiagnostic } from '../src';
import { projectError } from '../src/diagnostic';
import type { RoseProject, StorySource } from '@rose/runtime';
import type { GameManifest } from '../src';

const manifest: GameManifest = {
  format: 'rose-game/1',
  id: 'x',
  version: 1,
  title: 'X',
  entry: 'main',
};

const story: StorySource = {
  format: 'lp-story-source',
  id: 'x',
  version: 1,
  title: 'X',
  entry: 'main',
  scenes: {
    main: {
      commands: [
        { op: 'say', text: 'a' },
        { op: 'say', text: 'b' },
        { op: 'say', text: 'c' },
        { op: 'bg', asset: 'nope' },
        {
          op: 'if',
          cond: { kind: 'lit', value: true },
          then: [{ op: 'jump', to: 'other' }],
        },
      ],
    },
  },
};

const project: RoseProject = {
  dir: '/proj',
  manifest,
  manifestFile: '/proj/game.json',
  scenesDir: '/proj/story/scenes',
  assetsDir: '/proj/assets',
  sceneFiles: { main: '/proj/story/scenes/main.json' },
  story,
  diagnostics: [],
};

describe('describeStoryPath', () => {
  it('describes a command index with its op and field', () => {
    expect(describeStoryPath(['scenes', 'main', 'commands', 3, 'asset'], story)).toBe(
      '命令 #4 (bg) → asset',
    );
  });

  it('describes nested control-flow bodies', () => {
    // The op shown is the innermost command on the path (the jump itself).
    expect(describeStoryPath(['scenes', 'main', 'commands', 4, 'then', 0, 'to'], story)).toBe(
      '命令 #5 (jump) → then[0].to',
    );
  });

  it('falls back for non-command paths', () => {
    expect(describeStoryPath(['scenes', 'main', 'title'], story)).toBe('路径 scenes.main.title');
    expect(describeStoryPath(undefined, story)).toBeNull();
  });
});

describe('formatStoryDiagnostic', () => {
  it('renders file, command location, and message', () => {
    const line = formatStoryDiagnostic(
      {
        code: 'E_ASSET',
        severity: 'error',
        message: 'Unknown images asset: nope',
        sceneId: 'main',
        path: ['scenes', 'main', 'commands', 3, 'asset'],
      },
      project,
    );
    expect(line).toBe(
      '[错误] E_ASSET story/scenes/main.json · 命令 #4 (bg) → asset — Unknown images asset: nope',
    );
  });

  it('renders warnings and scene-level diagnostics', () => {
    const line = formatStoryDiagnostic(
      {
        code: 'W_UNKNOWN_SPEAKER',
        severity: 'warning',
        message: 'Speaker is not declared: ghost',
        sceneId: 'main',
        path: ['scenes', 'main', 'commands', 0],
      },
      project,
    );
    expect(line).toContain('[警告]');
    expect(line).toContain('命令 #1 (say)');
  });
});

describe('formatProjectDiagnostic', () => {
  it('prefixes severity labels', () => {
    expect(formatProjectDiagnostic(projectError('E_X', '坏了'))).toBe('[错误] E_X 坏了');
    expect(formatProjectDiagnostic({ severity: 'warning', code: 'W_X', message: '小心' })).toBe(
      '[警告] W_X 小心',
    );
  });
});
