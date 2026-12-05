/**
 * Asset manifest support: directory scanning and orphan detection.
 *
 * When `game.json` omits the `assets` section, the CLI derives the manifest
 * from `assets/images/` and `assets/audio/`: the asset id is the file path
 * relative to its kind directory without the extension, and the manifest
 * value is the public URL (the assets directory becomes the Vite public
 * dir, so `images/foo.svg` resolves to `/images/foo.svg`).
 *
 * Keys are always sorted so the generated manifest — and therefore the story
 * fingerprint used for save compatibility — is stable across runs.
 */

import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { projectError, projectWarning, type ProjectDiagnostic } from './diagnostic';

const IMAGE_EXTENSIONS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif']);
const AUDIO_EXTENSIONS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.flac', '.opus', '.aac']);

export interface ScannedAssets {
  images: Record<string, string>;
  audio: Record<string, string>;
}

export interface AssetScanResult {
  manifest: ScannedAssets;
  diagnostics: ProjectDiagnostic[];
  /** Every file under `images/` or `audio/`, posix-relative to the assets dir. */
  files: string[];
}

function toPosix(value: string): string {
  return value.split(path.sep).join('/');
}

async function walk(root: string, prefix = ''): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await walk(path.join(root, entry.name), relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    }
  }
  return files.toSorted();
}

function extensionOf(file: string): string {
  return path.extname(file).toLowerCase();
}

function idOf(file: string): string {
  const extension = path.extname(file);
  return toPosix(file.slice(0, file.length - extension.length));
}

function isDotFile(file: string): boolean {
  return file.split('/').some((segment) => segment.startsWith('.'));
}

/**
 * Scans the project assets directory and derives the asset manifest.
 * Missing directories yield an empty manifest rather than an error.
 */
export async function scanAssets(assetsDir: string): Promise<AssetScanResult> {
  const diagnostics: ProjectDiagnostic[] = [];
  const manifest: ScannedAssets = { images: {}, audio: {} };
  const seen = new Set<string>();
  const files = await walk(assetsDir);

  for (const file of files) {
    if (isDotFile(file)) continue;
    const [kindDir, ...rest] = file.split('/');
    if (kindDir !== 'images' && kindDir !== 'audio') {
      diagnostics.push(
        projectWarning(
          'W_ASSET_IGNORED',
          `assets/ 下的文件只能放在 images/ 或 audio/ 目录中（已忽略）：${file}`,
        ),
      );
      continue;
    }
    const relative = rest.join('/');
    if (!relative) continue;
    const extension = extensionOf(relative);
    const known =
      kindDir === 'images' ? IMAGE_EXTENSIONS.has(extension) : AUDIO_EXTENSIONS.has(extension);
    if (!known) {
      diagnostics.push(
        projectWarning(
          'W_ASSET_EXT',
          `assets/${file} 的扩展名不属于 ${kindDir} 资源（已忽略）：${extension || '(无扩展名)'}`,
        ),
      );
      continue;
    }
    const id = idOf(relative);
    const record = manifest[kindDir];
    if (record[id] !== undefined || seen.has(`${kindDir}:${id}`)) {
      diagnostics.push(
        projectError(
          'E_ASSET_COLLISION',
          `资源 id 冲突：${kindDir}/${id}（${file} 与 ${record[id]}）`,
        ),
      );
      continue;
    }
    seen.add(`${kindDir}:${id}`);
    record[id] = `${kindDir}/${relative}`;
  }

  const byKey = (entry: [string, string], other: [string, string]): number =>
    entry[0] < other[0] ? -1 : entry[0] > other[0] ? 1 : 0;

  return {
    manifest: {
      images: Object.fromEntries(Object.entries(manifest.images).toSorted(byKey)),
      audio: Object.fromEntries(Object.entries(manifest.audio).toSorted(byKey)),
    },
    diagnostics,
    files,
  };
}

/** Lists files under `images/` and `audio/`, posix-relative to the assets dir. */
export async function listAssetFiles(assetsDir: string): Promise<string[]> {
  return (await walk(assetsDir)).filter((file) => {
    if (isDotFile(file)) return false;
    const kindDir = file.split('/')[0];
    return kindDir === 'images' || kindDir === 'audio';
  });
}

/**
 * Returns true for manifest values that are not project files: absolute
 * URLs, protocol-relative URLs, data URLs, and root-relative paths.
 */
export function isExternalAssetPath(value: string): boolean {
  return (
    /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(value) ||
    value.startsWith('data:') ||
    value.startsWith('/')
  );
}
