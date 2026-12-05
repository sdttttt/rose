import { describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { runCli } from '../src';
import { createTempProject, manifestOf, recordingIo } from './helpers';

describe('runCli', () => {
  it('shows usage for help, --help, and missing commands', async () => {
    const { io, logs } = recordingIo();
    expect(await runCli(['help'], io)).toBe(0);
    expect(logs.join('\n')).toContain('rose check');

    expect(await runCli(['--help'], io)).toBe(0);
    expect(await runCli([], io)).toBe(2);
  });

  it('prints the version', async () => {
    const { io, logs } = recordingIo();
    expect(await runCli(['version'], io)).toBe(0);
    expect(logs.join('\n')).toMatch(/^rose v\d/);
  });

  it('rejects unknown commands with exit code 2', async () => {
    const { io, errors, logs } = recordingIo();
    expect(await runCli(['fly'], io)).toBe(2);
    expect(errors.join('\n')).toContain('未知命令');
    expect(logs.join('\n')).toContain('rose check');
  });

  it('dispatches check with the given directory', async () => {
    const dir = await createTempProject({
      'game.json': manifestOf(),
      'story/scenes/main.json': '[{ "op": "end" }]',
    });
    const { io, logs } = recordingIo();
    expect(await runCli(['check', dir], io)).toBe(0);
    expect(logs.join('\n')).toContain('检查通过');
  });

  it('dispatches check for a broken project with exit code 1', async () => {
    const dir = await createTempProject({ 'game.json': '{' });
    const { io, errors } = recordingIo();
    expect(await runCli(['check', dir], io)).toBe(1);
    expect(errors.join('\n')).toContain('E_MANIFEST_PARSE');
  });

  it('scaffolds a project through the new command', async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'rose-cli-'));
    const dir = path.join(parent, 'made-by-cli');
    const { io } = recordingIo();
    expect(await runCli(['new', dir, '--title', 'CLI 制造'], io)).toBe(0);
    const { io: checkIo } = recordingIo();
    expect(await runCli(['check', dir], checkIo)).toBe(0);
  });

  it('can be imported as a module without executing', async () => {
    // The entry guard must not fire when bin.ts is imported (vitest's argv[1]
    // is the test runner, not bin.ts). Importing it covers the guard logic.
    await import('../src/bin');
  });
});
