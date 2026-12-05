/**
 * `rose check` — validate a project without touching a browser or a bundler.
 *
 * Runs three layers of validation and prints every finding:
 * 1. Project load: manifest shape, scene files, derived asset manifest.
 * 2. Story compile: the full compiler diagnostic set via `checkStory`.
 * 3. Asset files: every declared path must exist; unreferenced files warn.
 *
 * Exit codes: 0 = clean (warnings allowed), 1 = errors found,
 * 2 = the project directory itself is unusable.
 */

import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import { checkStory } from '@rose/runtime';
import { isExternalAssetPath, listAssetFiles } from './assets';
import type { ProjectDiagnostic } from './diagnostic';
import { formatProjectDiagnostic, formatStoryDiagnostic } from './format';
import { loadProject, ProjectLoadError, type RoseProject } from './project';

export interface CheckIo {
  log: (line: string) => void;
  error: (line: string) => void;
}

export const consoleIo: CheckIo = {
  log: (line) => console.log(line),
  error: (line) => console.error(line),
};

async function checkAssetFiles(project: RoseProject): Promise<ProjectDiagnostic[]> {
  const diagnostics: ProjectDiagnostic[] = [];
  const assets = project.story.assets;
  const sections = [['images', assets?.images] as const, ['audio', assets?.audio] as const];
  for (const [kind, entries] of sections) {
    for (const [id, target] of Object.entries(entries ?? {})) {
      if (isExternalAssetPath(target)) continue;
      const file = path.join(project.assetsDir, target);
      try {
        await stat(file);
      } catch {
        diagnostics.push({
          severity: 'error',
          code: 'E_ASSET_MISSING',
          message: `${kind} 资源 ${id} 指向的文件不存在：${target}（相对 assets/ 目录）`,
        });
      }
    }
  }

  const declared = new Set(
    [...Object.values(assets?.images ?? {}), ...Object.values(assets?.audio ?? {})].map((value) =>
      value.split('\\').join('/'),
    ),
  );
  for (const file of await listAssetFiles(project.assetsDir)) {
    if (!declared.has(file)) {
      diagnostics.push({
        severity: 'warning',
        code: 'W_ASSET_UNUSED',
        message: `资源文件未被任何清单条目引用：${file}`,
      });
    }
  }
  return diagnostics;
}

export interface CheckSummary {
  errors: number;
  warnings: number;
  exitCode: number;
}

/**
 * Runs all checks and reports through `io`. Returns the process exit code.
 */
export async function runCheck(projectDir: string, io: CheckIo = consoleIo): Promise<number> {
  let project: RoseProject;
  try {
    project = await loadProject(projectDir);
  } catch (cause) {
    if (cause instanceof ProjectLoadError) {
      for (const diagnostic of cause.diagnostics) io.error(formatProjectDiagnostic(diagnostic));
      io.error(`项目无法加载：${cause.manifestFile}`);
      return 1;
    }
    throw cause;
  }

  for (const diagnostic of project.diagnostics) {
    (diagnostic.severity === 'error' ? io.error : io.log)(formatProjectDiagnostic(diagnostic));
  }

  const storyDiagnostics = checkStory(project.story);
  const assetDiagnostics = await checkAssetFiles(project);
  const all = [...storyDiagnostics, ...assetDiagnostics];

  for (const diagnostic of all) {
    const line = formatStoryDiagnostic(diagnostic, project);
    (diagnostic.severity === 'error' ? io.error : io.log)(line);
  }

  const errors = all.filter((diagnostic) => diagnostic.severity === 'error').length;
  const warnings =
    project.diagnostics.length +
    all.filter((diagnostic) => diagnostic.severity === 'warning').length;

  if (errors === 0 && warnings === 0) {
    io.log('✔ 检查通过：清单、场景、资源与剧本编译均无问题。');
  } else if (errors === 0) {
    io.log(`检查完成：0 个错误，${warnings} 个警告。`);
  } else {
    io.error(`检查完成：${errors} 个错误，${warnings} 个警告。`);
  }
  return errors > 0 ? 1 : 0;
}
