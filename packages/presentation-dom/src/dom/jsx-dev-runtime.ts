/**
 * Development-mode JSX runtime.
 *
 * Vite/Vitest dev transforms emit `jsxDEV(...)` from this module (matching
 * the React convention). The extra debug arguments of `jsxDEV` (key,
 * static-children flag, source location) are deliberately ignored — the
 * runtime builds the same node in both modes.
 */

import { jsx, type JsxProps } from './jsx-runtime';

export function jsxDEV<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: JsxProps | null,
): HTMLElementTagNameMap[K] {
  return jsx(tag, props);
}
