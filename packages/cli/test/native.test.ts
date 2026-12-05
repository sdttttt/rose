import { describe, expect, it } from 'vitest';
import { access, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  findNodeModule,
  importVite,
  loadViteFromDisk,
  materializeTemplateRoot,
  resolveEntryFile,
  TEMPLATE_ENTRY_TS,
  TEMPLATE_INDEX_HTML,
  ViteNotFoundError,
} from '../src';
import { delegateToSourceCli, findSourceCliEntry } from '../src';

async function tempPackageDir(manifest: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-pkg-'));
  await writeFile(path.join(dir, 'package.json'), manifest);
  return dir;
}

describe('findNodeModule', () => {
  it('finds vite by climbing from a nested directory', () => {
    // The repo's cli package links vite in its own node_modules.
    const found = findNodeModule(path.join(import.meta.dirname, '..', 'src'), 'vite');
    expect(found).not.toBeNull();
    expect(found).toContain('vite');
  });

  it('returns null when nothing provides the package', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-nomod-'));
    expect(findNodeModule(dir, 'vite')).toBeNull();
  });
});

describe('resolveEntryFile', () => {
  it('resolves string exports', async () => {
    const dir = await tempPackageDir(JSON.stringify({ exports: './src/main.ts' }));
    expect(resolveEntryFile(dir)).toBe(path.join(dir, 'src/main.ts'));
  });

  it('resolves condition objects preferring node then import', async () => {
    const dir = await tempPackageDir(
      JSON.stringify({
        exports: {
          '.': {
            types: './types.d.ts',
            import: { node: './dist/node.js', default: './dist/browser.js' },
            require: './dist/cjs.js',
          },
        },
      }),
    );
    expect(resolveEntryFile(dir)).toBe(path.join(dir, 'dist/node.js'));
  });

  it('falls back to main and then index.js', async () => {
    const withMain = await tempPackageDir(JSON.stringify({ main: './lib/entry.js' }));
    expect(resolveEntryFile(withMain)).toBe(path.join(withMain, 'lib/entry.js'));

    const bare = await mkdtemp(path.join(os.tmpdir(), 'rose-pkg-'));
    await writeFile(path.join(bare, 'package.json'), '{}');
    expect(resolveEntryFile(bare)).toBe(path.join(bare, 'index.js'));
  });

  it('returns null for unreadable manifests', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-pkg-'));
    // No package.json at all -> read fails -> null.
    expect(resolveEntryFile(dir)).toBeNull();
  });
});

describe('importVite', () => {
  it('loads the real vite module and caches it', async () => {
    const first = await importVite();
    expect(typeof first.createServer).toBe('function');
    expect(typeof first.build).toBe('function');
    const second = await importVite();
    expect(second).toBe(first);
  });

  it('resolves vite from disk when given an explicit base', async () => {
    const cliSrc = path.resolve(import.meta.dirname, '..', 'src');
    const mod = await loadViteFromDisk([cliSrc]);
    expect(typeof mod.createServer).toBe('function');
  });

  it('fails with a diagnostic when no base provides vite', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-novite-'));
    await expect(loadViteFromDisk([dir])).rejects.toThrow(ViteNotFoundError);
  });
});

describe('ViteNotFoundError', () => {
  it('includes attempted bases in the message', () => {
    const error = new ViteNotFoundError(['/a -> nope', '/b -> nope either']);
    expect(error.message).toContain('/a -> nope');
    expect(error.message).toContain('/b -> nope either');
  });
});

describe('materializeTemplateRoot', () => {
  it('writes the page shell into a temp dir', async () => {
    const root = await materializeTemplateRoot();
    await access(path.join(root, 'index.html'));
    await access(path.join(root, 'entry.ts'));
    expect(await readFile(path.join(root, 'index.html'), 'utf8')).toBe(TEMPLATE_INDEX_HTML);
    expect(await readFile(path.join(root, 'entry.ts'), 'utf8')).toBe(TEMPLATE_ENTRY_TS);
    // Cached across calls within the process.
    expect(await materializeTemplateRoot()).toBe(root);
  });
});

describe('findSourceCliEntry', () => {
  it('finds the repo checkout from a nested start dir', () => {
    const entry = findSourceCliEntry(import.meta.dirname);
    expect(entry).not.toBeNull();
    expect(entry).toContain(path.join('packages', 'cli', 'src', 'bin.ts'));
  });

  it('returns null when no checkout exists above', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-nosrc-'));
    expect(findSourceCliEntry(dir)).toBeNull();
  });
});

describe('delegateToSourceCli', () => {
  it('runs the source CLI in a subprocess and returns its exit code', async () => {
    const exit = await delegateToSourceCli(['version'], import.meta.dirname);
    expect(exit).toBe(0);
  });

  it('returns null when no source tree exists above the start dir', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rose-nodelegate-'));
    expect(await delegateToSourceCli(['version'], dir)).toBeNull();
  });
});
