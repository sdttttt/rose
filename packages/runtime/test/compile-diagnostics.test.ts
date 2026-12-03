import { describe, expect, it } from 'vitest';
import { checkStory, compileStory, StoryCompileError } from '../src/script';
import type { SceneSource, SourceCommand, StorySource } from '../src/script';

const base: StorySource = {
  format: 'lp-story-source',
  id: 'diagnostics',
  version: 1,
  title: 'Diagnostics',
  entry: 'main',
  scenes: { main: { commands: [{ op: 'say', text: 'hello' }] } },
};

function sourceWith(
  commands: SourceCommand[],
  extra: Partial<StorySource> = {},
  scenes: Record<string, SceneSource> = {},
): StorySource {
  return {
    ...base,
    ...extra,
    scenes: { main: { commands }, ...scenes },
  };
}

function codes(source: StorySource, options: Parameters<typeof checkStory>[1] = {}): string[] {
  return checkStory(source, options).map((diagnostic) => diagnostic.code);
}

function errors(source: StorySource, options: Parameters<typeof checkStory>[1] = {}): string[] {
  return checkStory(source, options)
    .filter((diagnostic) => diagnostic.severity === 'error')
    .map((diagnostic) => diagnostic.code);
}

describe('compile diagnostics - story level', () => {
  it('accepts a valid story without errors', () => {
    expect(errors(base)).toEqual([]);
    expect(compileStory(base).id).toBe('diagnostics');
  });

  it('rejects non-object sources', () => {
    expect(codes(null as unknown as StorySource)).toContain('E_SOURCE');
  });

  it('validates story metadata', () => {
    const source = {
      ...base,
      format: 'other',
      id: ' ',
      title: '',
      version: Number.NaN,
      design: { width: 0, height: -1 },
    } as unknown as StorySource;
    const result = codes(source);
    expect(result).toEqual(
      expect.arrayContaining([
        'E_FORMAT',
        'E_STORY_ID',
        'E_STORY_TITLE',
        'E_STORY_VERSION',
        'E_DESIGN',
      ]),
    );
  });

  it('requires scenes and a valid entry scene', () => {
    expect(codes({ ...base, scenes: {}, entry: 'main' })).toEqual(
      expect.arrayContaining(['E_SCENES', 'E_ENTRY']),
    );
    expect(codes({ ...base, entry: 'missing' })).toContain('E_ENTRY');
  });

  it('rejects non-object scenes and non-array commands', () => {
    const badScene = { ...base, scenes: { main: 42 } } as unknown as StorySource;
    expect(codes(badScene)).toContain('E_SCENE');

    const badCommands = sourceWith(42 as unknown as SourceCommand[]);
    expect(codes(badCommands)).toContain('E_COMMANDS');
  });
});

describe('compile diagnostics - command validation', () => {
  it('rejects non-object commands and unknown ops', () => {
    expect(codes(sourceWith([null as unknown as SourceCommand]))).toContain('E_COMMAND');
    expect(codes(sourceWith([{ op: 'nope' } as unknown as SourceCommand]))).toContain('E_COMMAND');
  });

  it('validates say fields and warns about unknown speakers', () => {
    expect(codes(sourceWith([{ op: 'say', text: 42 as unknown as string }]))).toContain('E_SAY');
    expect(codes(sourceWith([{ op: 'say', text: 'x', speaker: '' }]))).toContain('E_SAY');
    const warning = checkStory(sourceWith([{ op: 'say', text: 'x', speaker: 'ghost' }])).find(
      (diagnostic) => diagnostic.code === 'W_UNKNOWN_SPEAKER',
    );
    expect(warning?.severity).toBe('warning');
    expect(errors(sourceWith([{ op: 'say', text: 'x', speaker: 'ghost' }]))).toEqual([]);
  });

  it('validates stage commands', () => {
    expect(codes(sourceWith([{ op: 'show', slot: '', asset: 'a' }]))).toContain('E_SHOW');
    expect(codes(sourceWith([{ op: 'hide', slot: '' }]))).toContain('E_HIDE');
    expect(codes(sourceWith([{ op: 'wait', ms: -1 }]))).toContain('E_WAIT');
    expect(codes(sourceWith([{ op: 'fade', to: 'black' as never }]))).toContain('E_FADE');
    expect(codes(sourceWith([{ op: 'fade', to: 'cover', durationMs: -5 }]))).toContain('E_FADE');
  });

  it('validates set variables and expressions', () => {
    expect(
      codes(sourceWith([{ op: 'set', variable: '__proto__', value: { kind: 'lit', value: 1 } }])),
    ).toContain('E_VARIABLE');
    expect(
      codes(sourceWith([{ op: 'set', variable: 'prototype', value: { kind: 'lit', value: 1 } }])),
    ).toContain('E_VARIABLE');
    expect(
      codes(sourceWith([{ op: 'set', variable: 'constructor', value: { kind: 'lit', value: 1 } }])),
    ).toContain('E_VARIABLE');
    expect(
      codes(sourceWith([{ op: 'set', variable: '_valid1', value: { kind: 'lit', value: 1 } }])),
    ).not.toContain('E_VARIABLE');
    expect(
      codes(sourceWith([{ op: 'set', variable: 'ok', value: { kind: 'nope' } as never }])),
    ).toContain('E_EXPR');
    expect(
      codes(
        sourceWith([{ op: 'set', variable: 'ok', value: { kind: 'unary', op: '!' } as never }]),
      ),
    ).toContain('E_EXPR');
    expect(
      codes(
        sourceWith([{ op: 'set', variable: 'ok', value: { kind: 'binary', op: '&&' } as never }]),
      ),
    ).toContain('E_EXPR');
    expect(
      codes(
        sourceWith([
          {
            op: 'set',
            variable: 'ok',
            value: {
              kind: 'binary',
              op: '**',
              left: { kind: 'lit', value: 1 },
              right: { kind: 'lit', value: 2 },
            } as never,
          },
        ]),
      ),
    ).toContain('E_EXPR');
    expect(
      codes(sourceWith([{ op: 'set', variable: 'ok', value: { kind: 'var', name: 'bad name' } }])),
    ).toContain('E_VARIABLE');
    expect(
      codes(
        sourceWith([
          { op: 'set', variable: 'ok', value: { kind: 'lit', value: { nested: true } as never } },
        ]),
      ),
    ).toContain('E_EXPR');
  });

  it('validates labels', () => {
    expect(codes(sourceWith([{ op: 'label', name: '' }]))).toContain('E_LABEL');
    expect(
      codes(
        sourceWith([
          { op: 'label', name: 'a' },
          { op: 'label', name: 'a' },
        ]),
      ),
    ).toContain('E_DUP_LABEL');
  });

  it('validates targets', () => {
    expect(codes(sourceWith([{ op: 'jump', to: '' }]))).toContain('E_TARGET');
    expect(codes(sourceWith([{ op: 'jump', to: 'scene#' }]))).toContain('E_TARGET');
    expect(codes(sourceWith([{ op: 'jump', to: '#' }]))).toContain('E_TARGET');
    expect(codes(sourceWith([{ op: 'jump', to: 'missing' }]))).toContain('E_UNRESOLVED_TARGET');
    expect(codes(sourceWith([{ op: 'jump', to: '#missing' }]))).toContain('E_UNRESOLVED_TARGET');
  });

  it('validates choice structures', () => {
    expect(codes(sourceWith([{ op: 'choice', options: [] }]))).toContain('E_CHOICE');
    expect(codes(sourceWith([{ op: 'choice', options: [{ text: ' ', body: [] }] }]))).toContain(
      'E_CHOICE',
    );
    expect(
      codes(
        sourceWith([
          {
            op: 'choice',
            options: [
              { id: 'same', text: 'A', body: [] },
              { id: 'same', text: 'B', body: [] },
            ],
          },
        ]),
      ),
    ).toContain('E_DUP_CHOICE_ID');
    expect(
      codes(
        sourceWith([
          { op: 'choice', options: [{ text: 'A', body: 5 as unknown as SourceCommand[] }] },
        ]),
      ),
    ).toContain('E_COMMANDS');
  });

  it('validates plugin commands and custom command allowlists', () => {
    const unknown = sourceWith([{ op: 'command', name: 'plugin.effect' }]);
    expect(codes(unknown)).toContain('E_UNKNOWN_COMMAND');
    expect(codes(unknown, { allowUnknownCommands: true })).toContain('W_UNKNOWN_COMMAND');
    expect(errors(unknown, { allowUnknownCommands: true })).toEqual([]);
    expect(codes(unknown, { customCommands: ['plugin.effect'] })).not.toContain(
      'E_UNKNOWN_COMMAND',
    );
    expect(codes(sourceWith([{ op: 'command', name: '' }]))).toContain('E_COMMAND');
  });
});

describe('compile diagnostics - assets', () => {
  it('checks asset references when a manifest exists', () => {
    expect(
      codes(sourceWith([{ op: 'bg', asset: 'missing' }], { assets: { images: {} } })),
    ).toContain('E_ASSET');
    expect(
      codes(
        sourceWith([{ op: 'show', slot: 's', asset: 'missing' }], {
          assets: { images: { ok: 'ok.png' } },
        }),
      ),
    ).toContain('E_ASSET');
    expect(
      codes(sourceWith([{ op: 'audio.bgm', asset: 'missing' }], { assets: { audio: {} } })),
    ).toContain('E_ASSET');
    expect(
      codes(sourceWith([{ op: 'say', text: 'x', voice: 'missing' }], { assets: { audio: {} } })),
    ).toContain('E_ASSET');
    expect(codes(sourceWith([{ op: 'bg', asset: 'missing' }]))).not.toContain('E_ASSET');
  });

  it('accepts known assets', () => {
    const source = sourceWith(
      [
        { op: 'bg', asset: 'bg' },
        { op: 'show', slot: 's', asset: 'char' },
        { op: 'audio.bgm', asset: 'theme' },
        { op: 'audio.se', asset: 'click' },
        { op: 'audio.voice', asset: 'voice' },
      ],
      {
        assets: {
          images: { bg: 'bg.png', char: 'char.png' },
          audio: { theme: 'theme.mp3', click: 'click.mp3', voice: 'voice.mp3' },
        },
      },
    );
    expect(errors(source)).toEqual([]);
  });
});

describe('StoryCompileError', () => {
  it('throws with all diagnostics attached', () => {
    const source = sourceWith([{ op: 'jump', to: 'missing' }]);
    let caught: unknown;
    try {
      compileStory(source);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StoryCompileError);
    const compileError = caught as StoryCompileError;
    expect(compileError.diagnostics.some((d) => d.code === 'E_UNRESOLVED_TARGET')).toBe(true);
    expect(compileError.message).toContain('E_UNRESOLVED_TARGET');
  });

  it('does not throw from checkStory', () => {
    expect(() => checkStory(sourceWith([]))).not.toThrow();
  });
});
