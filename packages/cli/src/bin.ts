#!/usr/bin/env bun
/**
 * rose — configuration-driven game CLI.
 *
 * Only executes as a program; `runCli` lives in `./cli` so tests can import
 * it without spawning a process.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runCli } from './cli';

const invoked = process.argv[1]
  ? (() => {
      try {
        return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
      } catch {
        return false;
      }
    })()
  : false;

if (invoked) {
  process.exitCode = await runCli(process.argv.slice(2));
}
