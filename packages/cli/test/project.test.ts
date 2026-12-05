import { describe, expect, it } from 'vitest';
import { loadProject, ProjectLoadError } from '../src';
import { createTempProject, manifestOf } from './helpers';

describe('loadProject', () => {
  it('assembles scenes from array and object files deterministically', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf({ characters: { hero: { name: '主角' } } }),
      'story/scenes/b-second.json': '[{ "op": "end" }]',
      'story/scenes/a-first.json':
        '{ "title": "第一幕", "commands": [{ "op": "say", "text": "hi" }] }',
    });

    const project = await loadProject(dir);
    expect(project.manifest.title).toBe('测试游戏');
    expect(Object.keys(project.story.scenes)).toEqual(['a-first', 'b-second']);
    expect(project.story.scenes['a-first']?.title).toBe('第一幕');
    expect(project.story.characters?.hero?.name).toBe('主角');
    expect(project.sceneFiles['a-first']).toContain('a-first.json');

    const again = await loadProject(dir);
    expect(JSON.stringify(again.story)).toBe(JSON.stringify(project.story));
  });

  it('uses the auto-scanned asset manifest when assets are omitted', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '[{ "op": "end" }]',
      'assets/images/bg.svg': '<svg/>',
    });
    const project = await loadProject(dir);
    expect(project.story.assets.images).toEqual({ bg: 'images/bg.svg' });
  });

  it('keeps an explicit asset manifest without scanning', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf({ assets: { images: { hero: 'images/custom.svg' } } }),
      'story/scenes/main.json': '[{ "op": "end" }]',
    });
    const project = await loadProject(dir);
    expect(project.story.assets.images).toEqual({ hero: 'images/custom.svg' });
    expect(project.story.assets.audio).toEqual({});
  });

  it('reports the manifest file for missing or malformed game.json', async () => {
    const missing = await createTempProject({});
    await expect(loadProject(missing)).rejects.toMatchObject({
      name: 'ProjectLoadError',
      diagnostics: [{ code: 'E_MANIFEST_READ' }],
    });

    const broken = await createTempProject({ 'game.json': '{ not json' });
    const error = await loadProject(broken).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ProjectLoadError);
    if (error instanceof ProjectLoadError) {
      expect(error.diagnostics.map((d) => d.code)).toEqual(['E_MANIFEST_PARSE']);
      expect(error.message).toContain('game.json');
    }
  });

  it('collects all manifest validation errors at once', async () => {
    const dir = await createTempProject({ 'game.json': '{ "format": "rose-game/1" }' });
    const error = await loadProject(dir).catch((cause: unknown) => cause);
    if (error instanceof ProjectLoadError) {
      const codes = error.diagnostics.map((d) => d.code);
      expect(codes).toEqual(expect.arrayContaining(['E_ID', 'E_VERSION', 'E_TITLE', 'E_ENTRY']));
    } else {
      throw new Error('expected ProjectLoadError');
    }
  });

  it('requires a non-empty scenes directory', async () => {
    const missing = await createTempProject({ 'game.json': manifestOf() });
    await expect(loadProject(missing)).rejects.toMatchObject({
      diagnostics: [{ code: 'E_SCENES_DIR' }],
    });

    const empty = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/.gitkeep': '',
    });
    await expect(loadProject(empty)).rejects.toMatchObject({
      diagnostics: [{ code: 'E_SCENES_EMPTY' }],
    });
  });

  it('validates scene ids and file shapes', async () => {
    const badId = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/bad name.json': '[]',
    });
    await expect(loadProject(badId)).rejects.toMatchObject({
      diagnostics: [{ code: 'E_SCENE_ID' }],
    });

    const badShape = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '{ "nope": true }',
    });
    await expect(loadProject(badShape)).rejects.toMatchObject({
      diagnostics: [{ code: 'E_SCENE_FILE' }],
    });

    const badJson = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '[{',
    });
    await expect(loadProject(badJson)).rejects.toMatchObject({
      diagnostics: [{ code: 'E_SCENE_FILE' }],
    });
  });
});
