/**
 * @rose/cli
 * Configuration-driven game generator for the rose engine.
 *
 * A project is a directory with `game.json`, `story/scenes/*.json`, and
 * optional `assets/`; the CLI loads it, compiles it with the runtime
 * compiler, and serves or builds a complete playable game — no hand-written
 * entry code required.
 */

export {
  projectError,
  projectWarning,
  type ProjectDiagnostic,
  type ProjectSeverity,
} from './diagnostic';
export {
  isExternalAssetPath,
  listAssetFiles,
  scanAssets,
  type AssetScanResult,
  type ScannedAssets,
} from './assets';
export {
  validateManifest,
  type AssetSection,
  type CharacterManifest,
  type GameManifest,
  type ManifestValidation,
  type TitleScreenManifest,
} from './manifest';
export {
  ASSETS_DIR_NAME,
  DEFAULT_SCENES_DIR,
  loadProject,
  MANIFEST_FILE_NAME,
  ProjectLoadError,
  type RoseProject,
} from './project';
export { describeStoryPath, formatProjectDiagnostic, formatStoryDiagnostic } from './format';
export { consoleIo, runCheck, type CheckIo, type CheckSummary } from './check';
export { checkProjectOrReport } from './run';
export { runDev, startDevServer, type DevOptions } from './dev';
export { runBuild, type BuildOptions } from './build';
export {
  collectBundles,
  DesktopShellNotFoundError,
  locateShellTemplate,
  renderTauriConfig,
  resolveTauriCli,
  runDesktopExport,
  sanitizeIdentifier,
  slugifyProductName,
  TauriCliNotFoundError,
  type DesktopArtifact,
  type DesktopExportOptions,
  type TauriConfigPatch,
} from './desktop';
export { generatePlaceholderWav, PLACEHOLDER_IMAGE_SVG, type WavOptions } from './media';
export { runNew, type NewOptions } from './scaffold';
export { readCliVersion, runCli } from './cli';
export {
  createViteConfig,
  createWorkspaceAliases,
  renderEntrySource,
  rosePlugin,
  ROSE_CONFIG_ID,
  ROSE_ENTRY_ID,
  ROSE_STORY_ID,
  toEntryConfig,
  type RoseEntryConfig,
  type RoseViteOptions,
} from './vite-config';
export { materializeTemplateRoot, TEMPLATE_ENTRY_TS, TEMPLATE_INDEX_HTML } from './template';
export {
  findNodeModule,
  importVite,
  loadViteFromDisk,
  resolveEntryFile,
  ViteNotFoundError,
} from './vite-loader';
export { delegateToSourceCli, findSourceCliEntry } from './delegate';
