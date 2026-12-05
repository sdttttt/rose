/** Test helper: materializes an in-memory project layout into a temp dir. */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/** Creates a temp project directory from a map of relative path -> content. */
export async function createTempProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-cli-'));
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(dir, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return dir;
}

/** Records io output so tests can assert on CLI reports. */
export function recordingIo(): {
  logs: string[];
  errors: string[];
  io: { log: (line: string) => void; error: (line: string) => void };
} {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    errors,
    io: {
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
    },
  };
}

export function manifestOf(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: 'rose-game/1',
    id: 'test-game',
    version: 1,
    title: '测试游戏',
    entry: 'main',
    ...overrides,
  });
}
