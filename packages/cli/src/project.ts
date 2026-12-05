/**
 * Project loader: reads `game.json`, the scene files, and the asset
 * manifest, then assembles everything into a `StorySource`.
 *
 * This is the bridge between the author-facing project layout and the
 * compiler. Loading is deterministic: scenes are ordered by id and the
 * asset scan sorts its keys, so two loads of the same project produce
 * byte-identical story sources (and fingerprints).
 */

import { readFile, readdir } from 'node:fs/promises';
import * as path from 'node:path';
import type { SourceCommand, StorySource } from '@rose/runtime';
import { scanAssets, type ScannedAssets } from './assets';
import { isNonEmptyString, isRecord, projectError, type ProjectDiagnostic } from './diagnostic';
import { validateManifest, type GameManifest } from './manifest';

export const DEFAULT_SCENES_DIR = 'story/scenes';
export const MANIFEST_FILE_NAME = 'game.json';
export const ASSETS_DIR_NAME = 'assets';

/** Scene id guard: ids appear in jump targets as `scene` or `scene#label`. */
const SCENE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

interface LoadedScene {
  title?: string;
  commands: SourceCommand[];
}

export interface RoseProject {
  /** Absolute project directory. */
  dir: string;
  manifest: GameManifest;
  manifestFile: string;
  scenesDir: string;
  assetsDir: string;
  /** scene id -> absolute scene file, for diagnostics. */
  sceneFiles: Record<string, string>;
  /** Assembled, compiler-ready story source. */
  story: StorySource;
  /** Non-fatal diagnostics collected while loading (warnings only). */
  diagnostics: ProjectDiagnostic[];
}

/** Thrown when the project cannot be loaded; carries all found diagnostics. */
export class ProjectLoadError extends Error {
  constructor(
    readonly diagnostics: ProjectDiagnostic[],
    readonly manifestFile: string,
  ) {
    super(`项目加载失败：${manifestFile}`);
    this.name = 'ProjectLoadError';
  }
}

function sceneIdFromFile(name: string): string {
  return name.replace(/\.json$/, '');
}

async function loadSceneFile(file: string): Promise<LoadedScene> {
  const text = await readFile(file, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new Error(`JSON 解析失败：${(cause as Error).message}`, { cause });
  }
  if (Array.isArray(raw)) {
    return { commands: raw as SourceCommand[] };
  }
  if (isRecord(raw) && Array.isArray(raw.commands)) {
    return {
      ...(isNonEmptyString(raw.title) ? { title: raw.title } : {}),
      commands: raw.commands as SourceCommand[],
    };
  }
  throw new Error('场景文件必须是命令数组，或包含 commands 数组的对象。');
}

/**
 * Loads and validates the project. Throws `ProjectLoadError` with every
 * collected diagnostic when the manifest, scene files, or the derived
 * asset manifest contain errors.
 */
export async function loadProject(projectDir: string): Promise<RoseProject> {
  const dir = path.resolve(projectDir);
  const manifestFile = path.join(dir, MANIFEST_FILE_NAME);
  const relative = (file: string): string => path.relative(dir, file);

  const text = await readFile(manifestFile, 'utf8').catch(() => {
    throw new ProjectLoadError(
      [projectError('E_MANIFEST_READ', `无法读取 ${manifestFile}（文件不存在或不可读）。`)],
      manifestFile,
    );
  });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new ProjectLoadError(
      [projectError('E_MANIFEST_PARSE', `game.json 不是合法 JSON：${(cause as Error).message}`)],
      manifestFile,
    );
  }

  const { manifest, diagnostics } = validateManifest(raw);
  if (!manifest) {
    throw new ProjectLoadError(diagnostics, manifestFile);
  }

  const scenesDir = path.join(dir, manifest.story?.scenesDir ?? DEFAULT_SCENES_DIR);
  const assetsDir = path.join(dir, ASSETS_DIR_NAME);
  const loadDiagnostics: ProjectDiagnostic[] = [];

  let fileNames: string[];
  try {
    const entries = await readdir(scenesDir, { withFileTypes: true });
    fileNames = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .toSorted();
  } catch {
    throw new ProjectLoadError(
      [
        projectError(
          'E_SCENES_DIR',
          `场景目录不存在：${scenesDir}（默认 story/scenes，可用 story.scenesDir 配置）`,
        ),
      ],
      manifestFile,
    );
  }
  if (fileNames.length === 0) {
    throw new ProjectLoadError(
      [projectError('E_SCENES_EMPTY', `场景目录中没有 .json 文件：${scenesDir}`)],
      manifestFile,
    );
  }

  const scenes: Record<string, LoadedScene> = {};
  const sceneFiles: Record<string, string> = {};
  for (const name of fileNames) {
    const id = sceneIdFromFile(name);
    const file = path.join(scenesDir, name);
    if (!SCENE_ID_PATTERN.test(id)) {
      loadDiagnostics.push(
        projectError(
          'E_SCENE_ID',
          `场景文件名 ${name} 不是合法场景 id（需匹配 ${SCENE_ID_PATTERN.source}）。`,
        ),
      );
      continue;
    }
    try {
      scenes[id] = await loadSceneFile(file);
      sceneFiles[id] = file;
    } catch (cause) {
      loadDiagnostics.push(
        projectError('E_SCENE_FILE', `${relative(file)}：${(cause as Error).message}`),
      );
    }
  }
  if (loadDiagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    throw new ProjectLoadError([...diagnostics, ...loadDiagnostics], manifestFile);
  }

  let assets: ScannedAssets;
  if (manifest.assets) {
    assets = {
      images: manifest.assets.images ? { ...manifest.assets.images } : {},
      audio: manifest.assets.audio ? { ...manifest.assets.audio } : {},
    };
  } else {
    const scan = await scanAssets(assetsDir);
    loadDiagnostics.push(...scan.diagnostics);
    if (scan.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
      throw new ProjectLoadError([...diagnostics, ...loadDiagnostics], manifestFile);
    }
    assets = scan.manifest;
  }

  // Deterministic scene order keeps the assembled source byte-stable.
  const orderedScenes: Record<string, LoadedScene> = {};
  for (const id of Object.keys(scenes).toSorted()) {
    const scene = scenes[id];
    if (scene) orderedScenes[id] = scene;
  }

  const story: StorySource = {
    format: 'lp-story-source',
    id: manifest.id,
    version: manifest.version,
    title: manifest.title,
    entry: manifest.entry,
    ...(manifest.design ? { design: { ...manifest.design } } : {}),
    ...(manifest.variables ? { variables: { ...manifest.variables } } : {}),
    ...(manifest.characters ? { characters: { ...manifest.characters } } : {}),
    assets,
    scenes: orderedScenes,
  };

  return {
    dir,
    manifest,
    manifestFile,
    scenesDir,
    assetsDir,
    sceneFiles,
    story,
    diagnostics: loadDiagnostics,
  };
}
