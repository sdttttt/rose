/**
 * Shared run helpers for `rose dev` / `rose build`: load the project,
 * compile the story, and report any findings through the CLI io.
 */

import { compileStory, StoryCompileError, type CompiledStory } from '@rose/runtime';
import { formatProjectDiagnostic, formatStoryDiagnostic } from './format';
import { loadProject, ProjectLoadError, type RoseProject } from './project';
import type { CheckIo } from './check';

export type { CheckIo } from './check';
export { consoleIo } from './check';

/**
 * Loads and compiles the project, printing all diagnostics. Returns null
 * when the project cannot be used (exit code 1).
 */
export async function checkProjectOrReport(
  projectDir: string,
  io: CheckIo,
): Promise<{ project: RoseProject; compiled: CompiledStory } | null> {
  let project: RoseProject;
  try {
    project = await loadProject(projectDir);
  } catch (cause) {
    if (cause instanceof ProjectLoadError) {
      for (const diagnostic of cause.diagnostics) io.error(formatProjectDiagnostic(diagnostic));
      io.error(`项目无法加载：${cause.manifestFile}`);
      return null;
    }
    throw cause;
  }

  let compiled: CompiledStory;
  try {
    compiled = compileStory(project.story);
  } catch (cause) {
    if (cause instanceof StoryCompileError) {
      for (const diagnostic of cause.diagnostics) {
        io.error(formatStoryDiagnostic(diagnostic, project));
      }
      io.error('剧本编译失败，无法继续。');
      return null;
    }
    throw cause;
  }
  return { project, compiled };
}
