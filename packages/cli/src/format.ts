/**
 * Terminal formatting for CLI diagnostics.
 *
 * Story diagnostics from the compiler carry a `path` into the assembled
 * story source (e.g. `["scenes", "rose", "commands", 3, "asset"]`). This
 * module translates that path into a human-readable location: the scene
 * file, the command index with its op, and the remaining field path.
 */

import * as path from 'node:path';
import type { Diagnostic } from '@rose/runtime';
import { isRecord, type ProjectDiagnostic } from './diagnostic';
import type { RoseProject } from './project';

const SEVERITY_LABELS: Record<string, string> = { error: '错误', warning: '警告' };

export function formatProjectDiagnostic(diagnostic: ProjectDiagnostic): string {
  const label = SEVERITY_LABELS[diagnostic.severity] ?? diagnostic.severity;
  return `[${label}] ${diagnostic.code} ${diagnostic.message}`;
}

/**
 * Describes a compiler diagnostic path as `命令 #4 (say) → asset`.
 * Returns null for paths it cannot interpret.
 */
export function describeStoryPath(
  pathSegments: Array<string | number> | undefined,
  story: RoseProject['story'],
): string | null {
  if (!pathSegments || pathSegments.length === 0) return null;
  const [kind, sceneId, commandsKey] = pathSegments;
  if (kind !== 'scenes' || commandsKey !== 'commands' || typeof sceneId !== 'string') {
    return `路径 ${pathSegments.join('.')}`;
  }

  let node: unknown = story.scenes[sceneId]?.commands ?? [];
  let op: string | undefined;
  let commandIndex: number | undefined;
  const tail: string[] = [];

  for (const segment of pathSegments.slice(3)) {
    if (typeof segment === 'number') {
      if (commandIndex === undefined) {
        commandIndex = segment;
      } else {
        tail.push(`[${segment}]`);
      }
      node = Array.isArray(node) ? node[segment] : undefined;
    } else {
      tail.push(`.${segment}`);
      node = isRecord(node) ? node[segment] : undefined;
    }
    if (isRecord(node) && typeof node.op === 'string') {
      op = node.op;
    }
  }

  const head = commandIndex === undefined ? '' : `命令 #${commandIndex + 1}`;
  const opLabel = op ? ` (${op})` : '';
  const tailLabel = tail.length > 0 ? ` → ${tail.join('').replace(/^\./, '')}` : '';
  const description = `${head}${opLabel}${tailLabel}`.trim();
  return description.length > 0 ? description : null;
}

/** Formats a compiler diagnostic with its file and command location. */
export function formatStoryDiagnostic(diagnostic: Diagnostic, project: RoseProject): string {
  const label = SEVERITY_LABELS[diagnostic.severity] ?? diagnostic.severity;
  const parts: string[] = [];

  if (diagnostic.sceneId !== undefined) {
    const file = project.sceneFiles[diagnostic.sceneId];
    parts.push(file ? path.relative(project.dir, file) : `场景 ${diagnostic.sceneId}`);
  }
  const location = describeStoryPath(diagnostic.path, project.story);
  if (location) parts.push(location);

  const where = parts.join(' · ');
  return `[${label}] ${diagnostic.code}${where ? ` ${where}` : ''} — ${diagnostic.message}`;
}
