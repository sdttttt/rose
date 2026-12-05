#!/usr/bin/env bun
/**
 * rose — configuration-driven game CLI.
 *
 * Only executes as a program; `runCli` lives in `./cli` so tests can import
 * it without spawning a process. The entry guard must work both for
 * `bun run src/bin.ts` and for a `bun build --compile` standalone binary,
 * where `import.meta.url` points into the embedded virtual filesystem and
 * only `import.meta.main` identifies the entry.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli';

const meta = import.meta as { main?: boolean };
const isEntry =
  meta.main === true ||
  (process.argv[1]
    ? (() => {
        try {
          return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
        } catch {
          return false;
        }
      })()
    : false);

if (isEntry) {
  process.exitCode = await runCli(process.argv.slice(2));
}
