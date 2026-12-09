/**
 * Dev-only entry: re-exports the optional debug plugin so hosts can load it
 * through a dynamic import inside a dev-gated branch, keeping it out of
 * production bundles. Import `@rose/web/debug`, never this module
 * from static code.
 */

export { createDebugPlugin } from '@rose/runtime';
