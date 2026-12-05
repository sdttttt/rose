/**
 * Shared diagnostic type for the project layer (manifest, scenes, assets).
 *
 * Story-level diagnostics come from the compiler; everything the CLI itself
 * discovers (manifest shape, file existence, asset collisions) is reported
 * with this shape so all output flows through one formatter.
 */

export type ProjectSeverity = 'error' | 'warning';

export interface ProjectDiagnostic {
  severity: ProjectSeverity;
  /** Stable machine-readable code, e.g. `E_MANIFEST_FORMAT`. */
  code: string;
  message: string;
}

/** Creates an error diagnostic. */
export function projectError(code: string, message: string): ProjectDiagnostic {
  return { severity: 'error', code, message };
}

/** Creates a warning diagnostic. */
export function projectWarning(code: string, message: string): ProjectDiagnostic {
  return { severity: 'warning', code, message };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}
