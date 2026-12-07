import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { access, readFile } from 'node:fs/promises';
import { loadProject, runNew } from '../src';
import { recordingIo } from './helpers';

describe('runNew', () => {
  it('scaffolds a project that loads and checks cleanly', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, 'my-game');
    const { io, errors } = recordingIo();

    expect(await runNew(dir, {}, io)).toBe(0);
    expect(errors).toEqual([]);

    for (const file of [
      'game.json',
      'story/scenes/opening.json',
      'assets/images/opening.svg',
      'assets/audio/bgm-open.wav',
      'README.md',
    ]) {
      await access(path.join(dir, file));
    }

    const project = await loadProject(dir);
    expect(project.manifest.title).toBe('my-game');
    expect(project.manifest.id).toBe('my-game');
    expect(project.story.entry).toBe('opening');
    expect(project.story.assets.audio?.['bgm-open']).toBe('audio/bgm-open.wav');
    expect(project.diagnostics).toEqual([]);
  });

  it('accepts a custom title and keeps the id from the directory name', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, 'space oddity_2');
    const { io } = recordingIo();
    expect(await runNew(dir, { title: '太空怪谈' }, io)).toBe(0);

    const project = await loadProject(dir);
    expect(project.manifest.title).toBe('太空怪谈');
    expect(project.manifest.id).toBe('space-oddity-2');
  });

  it('slugifies odd names and falls back when nothing remains', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, '???');
    const { io } = recordingIo();
    expect(await runNew(dir, {}, io)).toBe(0);
    const project = await loadProject(dir);
    expect(project.manifest.id).toBe('rose-game');
  });

  it('refuses to overwrite a non-empty directory', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, 'occupied');
    const { io, errors } = recordingIo();
    expect(await runNew(dir, {}, io)).toBe(0);
    expect(await runNew(dir, {}, io)).toBe(1);
    expect(errors.join('\n')).toContain('不是空');
  });

  it('generates a valid placeholder wav', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, 'wav');
    await runNew(dir, {}, recordingIo().io);
    const wav = await readFile(path.join(dir, 'assets/audio/bgm-open.wav'));
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.length).toBeGreaterThan(44);
  });
});

describe('scaffold .gitignore', () => {
  it('emits a gitignore covering desktop export artifacts', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-new-'));
    const dir = path.join(parent, 'ignored');
    expect(await runNew(dir, {}, recordingIo().io)).toBe(0);
    const gitignore = await readFile(path.join(dir, '.gitignore'), 'utf8');
    expect(gitignore).toContain('.rose-desktop/');
    expect(gitignore).toContain('dist-desktop/');
  });
});
