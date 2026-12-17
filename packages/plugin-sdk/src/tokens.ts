/**
 * Central catalog of every `ServiceToken` name in the repository.
 *
 * Tokens are identified by their string name (`Symbol.for` merges same names
 * across packages), so this catalog stores names rather than token objects —
 * presentation-layer tokens cannot be imported here without inverting the
 * dependency direction. The audit test (`packages/runtime/test/
 * token-catalog.test.ts`) extracts every `createServiceToken` call site and
 * every `requires:` reference from the sources and checks both against this
 * list, so a token typo or an undeclared provider fails in tests instead of
 * silently disappearing at runtime.
 */

/** Metadata for one known service token. */
export interface ServiceTokenInfo {
  /** Name passed to `createServiceToken`. */
  readonly name: string;
  /** Who provides the service. */
  readonly provider: string;
  /**
   * True when the token is normally provided before plugins run (host
   * `extraServices`), so the runtime-side audit cannot assert a plugin
   * provides it.
   */
  readonly hostProvided?: boolean;
  /** True when the service is legitimately optional (may never be provided). */
  readonly optional?: boolean;
}

/**
 * Every service token in the repository. Adding a token means adding an
 * entry here (same three-way sync discipline as the event catalog).
 */
export const SERVICE_TOKEN_CATALOG: readonly ServiceTokenInfo[] = [
  { name: 'save', provider: 'save plugin (runtime built-in)' },
  { name: 'settings', provider: 'settings plugin (runtime built-in)' },
  { name: 'history', provider: 'history plugin (runtime built-in)' },
  {
    name: 'debug',
    provider: 'debug plugin (opt-in, @rose/web ./debug or createDebugPlugin)',
    optional: true,
  },
  {
    name: 'assets.loader',
    provider: '@rose/web assetLoader option',
    hostProvided: true,
    optional: true,
  },
  {
    name: 'dom.layers',
    provider: '@rose/web extraServices (presentation layers)',
    hostProvided: true,
  },
  {
    name: 'dom.input',
    provider: '@rose/web extraServices (presentation input)',
    hostProvided: true,
  },
  { name: 'avg.seen', provider: 'seen-tracker plugin (@rose/avg-plugins)' },
];
