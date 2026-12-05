/**
 * `game.json` — the author-facing project manifest for configuration-driven
 * games (`rose-game/1`).
 *
 * The manifest is the single authoring surface: story metadata, characters,
 * theme tokens, title screen copy, and asset declarations. The CLI assembles
 * it into a `StorySource`; the manifest itself never reaches the compiler.
 *
 * Every author-facing field lives here exactly once. Scene files only carry
 * commands (and an optional scene title), so there is a single source of
 * truth for story-level metadata.
 */

import type { JsonValue } from '@rose/plugin-sdk';
import {
  isNonEmptyString,
  isRecord,
  projectError,
  projectWarning,
  type ProjectDiagnostic,
} from './diagnostic';

export interface CharacterManifest {
  name: string;
  color?: string;
}

export interface AssetSection {
  images?: Record<string, string>;
  audio?: Record<string, string>;
}

/**
 * Title screen copy. Rendered by `@rose/presentation-dom` and wired up by
 * `createWebRuntime({ titleScreen })`; the structurally identical type lives
 * there, so the CLI does not depend on the browser package.
 */
export interface TitleScreenManifest {
  eyebrow?: string;
  heading: string;
  subtitle?: string;
  description?: string;
  startLabel?: string;
  hint?: string;
}

export interface GameManifest {
  format: 'rose-game/1';
  /** Stable story id; also derives the default storage database name. */
  id: string;
  version: number;
  title: string;
  /** Scene id where `Runtime.start()` begins. */
  entry: string;
  /** Stage design resolution. Defaults to 1920x1080. */
  design?: { width: number; height: number };
  variables?: Record<string, JsonValue>;
  characters?: Record<string, CharacterManifest>;
  /**
   * Explicit asset manifest. Paths are relative to the project `assets/`
   * directory (which becomes the Vite public dir). When omitted, the CLI
   * scans `assets/images/` and `assets/audio/` and derives the manifest.
   */
  assets?: AssetSection;
  /** Theme token overrides (`ThemeTokens` keys, string values). */
  theme?: Record<string, string>;
  /** Title screen copy; `false` starts the story immediately. */
  titleScreen?: TitleScreenManifest | false;
  /** Expression engine. `wasm` loads the bundled Rust evaluator with a JS fallback. */
  expr?: 'wasm' | 'js';
  storage?: { databaseName?: string };
  /** Scene layout. Only `scenesDir` is configurable; defaults to `story/scenes`. */
  story?: { scenesDir?: string };
}

const TITLE_SCREEN_KEYS = new Set([
  'eyebrow',
  'heading',
  'subtitle',
  'description',
  'startLabel',
  'hint',
]);
const MANIFEST_KEYS = new Set([
  'format',
  'id',
  'version',
  'title',
  'entry',
  'design',
  'variables',
  'characters',
  'assets',
  'theme',
  'titleScreen',
  'expr',
  'storage',
  'story',
]);

export interface ManifestValidation {
  /** Parsed manifest, or `null` when any error diagnostic was produced. */
  manifest: GameManifest | null;
  diagnostics: ProjectDiagnostic[];
}

/**
 * Validates an already-parsed `game.json` value. Collects all problems
 * instead of failing on the first one so authors can fix everything at once.
 */
export function validateManifest(raw: unknown): ManifestValidation {
  const diagnostics: ProjectDiagnostic[] = [];
  const error = (code: string, message: string): void => {
    diagnostics.push(projectError(code, message));
  };

  if (!isRecord(raw)) {
    error('E_MANIFEST', 'game.json 的顶层内容必须是一个 JSON 对象。');
    return { manifest: null, diagnostics };
  }

  if (raw.format !== 'rose-game/1') {
    error('E_FORMAT', 'game.json 的 format 字段必须是 "rose-game/1"。');
  }
  if (!isNonEmptyString(raw.id)) {
    error('E_ID', 'game.json 的 id 必须是非空字符串。');
  }
  if (typeof raw.version !== 'number' || !Number.isFinite(raw.version)) {
    error('E_VERSION', 'game.json 的 version 必须是有限数字。');
  }
  if (!isNonEmptyString(raw.title)) {
    error('E_TITLE', 'game.json 的 title 必须是非空字符串。');
  }
  if (!isNonEmptyString(raw.entry)) {
    error('E_ENTRY', 'game.json 的 entry 必须是非空字符串（入口场景 id）。');
  }

  if (raw.design !== undefined) {
    const design = raw.design;
    if (
      !isRecord(design) ||
      typeof design.width !== 'number' ||
      typeof design.height !== 'number' ||
      !(design.width > 0) ||
      !(design.height > 0)
    ) {
      error('E_DESIGN', 'game.json 的 design 必须包含正数的 width 与 height。');
    }
  }

  if (raw.variables !== undefined && !isRecord(raw.variables)) {
    error('E_VARIABLES', 'game.json 的 variables 必须是 JSON 对象。');
  }

  if (raw.characters !== undefined) {
    if (!isRecord(raw.characters)) {
      error('E_CHARACTERS', 'game.json 的 characters 必须是对象。');
    } else {
      for (const [id, value] of Object.entries(raw.characters)) {
        if (!isRecord(value) || !isNonEmptyString(value.name)) {
          error('E_CHARACTERS', `角色 ${id} 必须是包含非空 name 的对象。`);
        } else if (value.color !== undefined && typeof value.color !== 'string') {
          error('E_CHARACTERS', `角色 ${id} 的 color 必须是字符串。`);
        }
      }
    }
  }

  if (raw.assets !== undefined) {
    if (!isRecord(raw.assets)) {
      error('E_ASSETS', 'game.json 的 assets 必须是对象。');
    } else {
      for (const kind of ['images', 'audio'] as const) {
        const section = raw.assets[kind];
        if (section === undefined) continue;
        if (!isRecord(section)) {
          error('E_ASSETS', `game.json 的 assets.${kind} 必须是对象。`);
          continue;
        }
        for (const [id, target] of Object.entries(section)) {
          if (!isNonEmptyString(target)) {
            error('E_ASSETS', `资源 ${kind}.${id} 必须映射到非空字符串路径。`);
          }
        }
      }
    }
  }

  if (raw.theme !== undefined) {
    if (!isRecord(raw.theme)) {
      error('E_THEME', 'game.json 的 theme 必须是对象。');
    } else {
      for (const [key, value] of Object.entries(raw.theme)) {
        if (typeof value !== 'string') {
          error('E_THEME', `主题变量 ${key} 必须是字符串。`);
        }
      }
    }
  }

  if (raw.titleScreen !== undefined && raw.titleScreen !== false) {
    const spec = raw.titleScreen;
    if (!isRecord(spec) || !isNonEmptyString(spec.heading)) {
      error('E_TITLE_SCREEN', 'game.json 的 titleScreen 必须是包含非空 heading 的对象，或 false。');
    } else {
      for (const key of Object.keys(spec)) {
        if (!TITLE_SCREEN_KEYS.has(key)) {
          diagnostics.push(
            projectWarning('W_TITLE_SCREEN_KEY', `titleScreen 含有未知字段：${key}`),
          );
        } else if (key !== 'heading' && typeof spec[key] !== 'string') {
          error('E_TITLE_SCREEN', `titleScreen.${key} 必须是字符串。`);
        }
      }
    }
  }

  if (raw.expr !== undefined && raw.expr !== 'wasm' && raw.expr !== 'js') {
    error('E_EXPR', 'game.json 的 expr 必须是 "wasm" 或 "js"。');
  }

  if (raw.storage !== undefined) {
    if (!isRecord(raw.storage)) {
      error('E_STORAGE', 'game.json 的 storage 必须是对象。');
    } else if (
      raw.storage.databaseName !== undefined &&
      !isNonEmptyString(raw.storage.databaseName)
    ) {
      error('E_STORAGE', 'game.json 的 storage.databaseName 必须是非空字符串。');
    }
  }

  if (raw.story !== undefined) {
    if (!isRecord(raw.story)) {
      error('E_STORY', 'game.json 的 story 必须是对象。');
    } else if (raw.story.scenesDir !== undefined && !isNonEmptyString(raw.story.scenesDir)) {
      error('E_STORY', 'game.json 的 story.scenesDir 必须是非空字符串。');
    }
  }

  for (const key of Object.keys(raw)) {
    if (!MANIFEST_KEYS.has(key)) {
      diagnostics.push(projectWarning('W_UNKNOWN_KEY', `game.json 含有未知字段：${key}`));
    }
  }

  const hasErrors = diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  return {
    manifest: hasErrors ? null : (raw as unknown as GameManifest),
    diagnostics,
  };
}
