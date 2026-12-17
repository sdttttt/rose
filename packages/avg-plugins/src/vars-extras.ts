/**
 * vars-extras: story variable helpers.
 *
 * Commands:
 * - `vars.random` { min, max, into }   — random integer in [min, max], stored into `into`
 * - `vars.add`    { name, amount }     — adds a finite number to an existing variable
 * - `vars.toggle` { name }             — boolean flip (missing reads as false)
 * - `vars.copy`   { from, to }         — copies one variable to another
 *
 * Randomness note: `vars.random` draws immediately and stores the result in
 * `vars`, so the draw happens once and the saved value is stable across
 * restores. Never draw again on load — that would desync replays.
 *
 * Architecture note (pressure-test): command args are plain JSON, not Expr
 * ASTs, so a command cannot evaluate story expressions itself. Everything
 * here therefore works on literal values and variable names only. Dynamic
 * composition has to go through the script's own `set` first.
 */

import type { CommandMetadata, JsonValue, Plugin } from '@rose/plugin-sdk';
import { schema, type Schema } from '@rose/plugin-sdk';

const COMMANDS = ['vars.random', 'vars.add', 'vars.toggle', 'vars.copy'] as const;

function readNumber(args: Record<string, JsonValue>, key: string): number | undefined {
  const value = args[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function readName(args: Record<string, JsonValue>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Compile-time arg schemas: unknown fields are issues so typos surface. */
const ARG_SCHEMAS: Record<(typeof COMMANDS)[number], Schema<unknown>> = {
  'vars.random': schema.object({
    min: schema.number(),
    max: schema.number(),
    into: schema.string({ minLength: 1 }),
  }),
  'vars.add': schema.object({
    name: schema.string({ minLength: 1 }),
    amount: schema.number(),
  }),
  'vars.toggle': schema.object({ name: schema.string({ minLength: 1 }) }),
  'vars.copy': schema.object({
    from: schema.string({ minLength: 1 }),
    to: schema.string({ minLength: 1 }),
  }),
};

/** Shared metadata: every command requires an object with string names. */
function metadataFor(name: (typeof COMMANDS)[number]): CommandMetadata {
  return {
    summary: `vars-extras: ${name}`,
    schema: ARG_SCHEMAS[name],
  };
}

/**
 * Compile-time metadata catalog for every command this plugin registers.
 * Wire it into `compileStory({ commandMetadata })` (the CLI does this via
 * the plugin registry) to catch malformed args before a run.
 */
export const VARS_EXTRAS_COMMAND_METADATA: Record<string, CommandMetadata> = Object.fromEntries(
  COMMANDS.map((name) => [name, metadataFor(name)]),
);

export interface VarsExtrasOptions {
  /**
   * Random source, for tests. Defaults to `Math.random`. Called once per
   * `vars.random`; the mapped integer lands in `vars` immediately.
   */
  random?: () => number;
}

export function createVarsExtrasPlugin(options: VarsExtrasOptions = {}): Plugin {
  const random = options.random ?? Math.random;
  return {
    id: 'avg.vars-extras',
    order: 60,
    setup(context) {
      context.commands.register(
        'vars.random',
        (raw, commandContext) => {
          const args = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
            string,
            JsonValue
          >;
          const min = readNumber(args, 'min') ?? 0;
          const max = readNumber(args, 'max') ?? 1;
          const into = readName(args, 'into');
          if (!into) {
            context.log.warn('vars.random: missing "into" variable name');
            return;
          }
          // Draw once, store immediately: save/restore replays the stored
          // value instead of re-rolling.
          const low = Math.min(min, max);
          const high = Math.max(min, max);
          const roll = Math.floor(random() * (high - low + 1)) + low;
          commandContext.setVar(into, roll);
        },
        metadataFor('vars.random'),
      );

      context.commands.register(
        'vars.add',
        (raw, commandContext) => {
          const args = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
            string,
            JsonValue
          >;
          const name = readName(args, 'name');
          const amount = readNumber(args, 'amount') ?? 0;
          if (!name) {
            context.log.warn('vars.add: missing "name"');
            return;
          }
          const current = commandContext.vars[name];
          // Missing or non-numeric bases start from 0 so authors do not
          // need to pre-declare counters.
          const base = typeof current === 'number' && Number.isFinite(current) ? current : 0;
          const sum = base + amount;
          commandContext.setVar(name, Number.isFinite(sum) ? sum : 0);
        },
        metadataFor('vars.add'),
      );

      context.commands.register(
        'vars.toggle',
        (raw, commandContext) => {
          const args = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
            string,
            JsonValue
          >;
          const name = readName(args, 'name');
          if (!name) {
            context.log.warn('vars.toggle: missing "name"');
            return;
          }
          commandContext.setVar(name, !commandContext.vars[name]);
        },
        metadataFor('vars.toggle'),
      );

      context.commands.register(
        'vars.copy',
        (raw, commandContext) => {
          const args = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<
            string,
            JsonValue
          >;
          const from = readName(args, 'from');
          const to = readName(args, 'to');
          if (!from || !to) {
            context.log.warn('vars.copy: need "from" and "to"');
            return;
          }
          const value = commandContext.vars[from];
          commandContext.setVar(to, value === undefined ? null : value);
        },
        metadataFor('vars.copy'),
      );
    },
  };
}
