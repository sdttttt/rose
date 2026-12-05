import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { checkProjectOrReport, runCheck } from '../src';
import { createTempProject, manifestOf, recordingIo } from './helpers';

const FIXTURE = fileURLToPath(new URL('./fixtures/little-prince', import.meta.url));

const CLEAN = manifestOf();

describe('runCheck', () => {
  it('passes a clean project with exit code 0', async () => {
    const dir = await createTempProject({
      'game.json': CLEAN,
      'story/scenes/main.json': '[{ "op": "end" }]',
    });
    const { io, logs, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(0);
    expect(errors).toEqual([]);
    expect(logs.join('\n')).toContain('检查通过');
  });

  it('reports unknown assets from scene commands with file and command locations', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf({ characters: { hero: { name: '主角' } } }),
      'story/scenes/main.json': JSON.stringify([
        { op: 'say', speaker: 'hero', text: 'a' },
        { op: 'bg', asset: 'no-such-bg' },
        { op: 'end' },
      ]),
    });
    const { io, logs, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(1);
    const report = [...errors, ...logs].join('\n');
    expect(report).toContain('E_ASSET');
    expect(report).toContain('main.json');
    expect(report).toContain('命令 #2 (bg)');
  });

  it('errors when a declared asset file is missing', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf({ assets: { images: { ghost: 'images/ghost.svg' } } }),
      'story/scenes/main.json': '[{ "op": "end" }]',
    });
    const { io, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(1);
    expect(errors.join('\n')).toContain('E_ASSET_MISSING');
    expect(errors.join('\n')).toContain('images/ghost.svg');
  });

  it('warns on unreferenced asset files but still exits 0', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf({ assets: { images: { used: 'images/used.svg' } } }),
      'story/scenes/main.json': '[{ "op": "end" }]',
      'assets/images/used.svg': '<svg/>',
      'assets/images/orphan.svg': '<svg/>',
    });
    const { io, logs, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(0);
    expect(errors).toEqual([]);
    expect(logs.join('\n')).toContain('W_ASSET_UNUSED');
    expect(logs.join('\n')).toContain('orphan.svg');
  });

  it('surfaces compile errors for invalid commands', async () => {
    const dir = await createTempProject({
      'game.json': CLEAN,
      'story/scenes/main.json': '[{ "op": "wait", "ms": -5 }, { "op": "end" }]',
    });
    const { io, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(1);
    expect(errors.join('\n')).toContain('E_WAIT');
  });

  it('returns 1 for unloadable projects', async () => {
    const dir = await createTempProject({ 'game.json': '{' });
    const { io, errors } = recordingIo();
    expect(await runCheck(dir, io)).toBe(1);
    expect(errors.join('\n')).toContain('E_MANIFEST_PARSE');
  });

  it('validates the little-prince fixture (demo parity)', async () => {
    const { io, errors, logs } = recordingIo();
    expect(await runCheck(FIXTURE, io)).toBe(0);
    expect(errors).toEqual([]);
    expect(logs.join('\n')).toContain('检查通过');
  });

  it('checkProjectOrReport reports story compile failures', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '[{ "op": "jump", "to": "missing-scene" }]',
    });
    const { io, errors } = recordingIo();
    expect(await checkProjectOrReport(dir, io)).toBeNull();
    expect(errors.join('\n')).toContain('E_UNRESOLVED_TARGET');
  });
});
