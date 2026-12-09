/**
 * vars-extras plugin tests.
 *
 * Drives the real interpreter through the test harness, asserting resulting
 * vars, determinism of the random draw, and compile-time metadata checks.
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness } from '@rose/runtime/testing';
import { checkStory, compileStory } from '@rose/runtime';
import { createVarsExtrasPlugin, VARS_EXTRAS_COMMAND_METADATA } from '../src/vars-extras';

interface Scenario {
  id: string;
  commands: Array<Record<string, unknown>>;
  variables?: Record<string, unknown>;
}

function makeStory(scenario: Scenario, customCommands: string[]): ReturnType<typeof compileStory> {
  return compileStory(
    {
      format: 'lp-story-source',
      id: scenario.id,
      version: 1,
      title: scenario.id,
      entry: 'main',
      ...(scenario.variables === undefined ? {} : { variables: scenario.variables as never }),
      scenes: { main: { commands: scenario.commands as never } },
    },
    { customCommands, commandMetadata: VARS_EXTRAS_COMMAND_METADATA },
  );
}

describe('vars-extras', () => {
  it('stores a deterministic draw: fixed source, stored value, stable on restore', async () => {
    const plugin = createVarsExtrasPlugin({ random: () => 0.999 });
    const story = makeStory(
      {
        id: 'roll',
        commands: [{ op: 'command', name: 'vars.random', args: { min: 1, max: 6, into: 'dice' } }],
      },
      ['vars.random'],
    );
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    expect(harness.runtime.capture().execution.vars['dice']).toBe(6);

    // The stored value survives a save/restore round-trip without re-rolling.
    const record = harness.runtime.capture();
    await harness.runtime.restore(record);
    expect(harness.runtime.capture().execution.vars['dice']).toBe(6);
  });

  it('clamps reversed bounds; real draws stay in range', async () => {
    // Fixed source 0 maps to the low bound: proves reversed bounds are
    // normalized instead of producing out-of-range values.
    const clamped = createVarsExtrasPlugin({ random: () => 0 });
    const story = makeStory(
      {
        id: 'roll-clamp',
        commands: [{ op: 'command', name: 'vars.random', args: { min: 5, max: 1, into: 'a' } }],
      },
      ['vars.random'],
    );
    const harness = createTestHarness({ story, plugins: [clamped] });
    await harness.runtime.start();
    expect(harness.runtime.capture().execution.vars['a']).toBe(1);

    // A real random source must stay inside [1, 10].
    const ranged = makeStory(
      {
        id: 'roll-range',
        commands: [{ op: 'command', name: 'vars.random', args: { min: 1, max: 10, into: 'b' } }],
      },
      ['vars.random'],
    );
    const rangedHarness = createTestHarness({ story: ranged, plugins: [createVarsExtrasPlugin()] });
    await rangedHarness.runtime.start();
    const b = rangedHarness.runtime.capture().execution.vars['b'];
    expect(b).toBeGreaterThanOrEqual(1);
    expect(b).toBeLessThanOrEqual(10);
  });

  it('adds to counters, treating missing bases as zero', async () => {
    const story = makeStory(
      {
        id: 'counter',
        commands: [
          { op: 'command', name: 'vars.add', args: { name: 'coins', amount: 5 } },
          { op: 'command', name: 'vars.add', args: { name: 'coins', amount: 2.5 } },
          { op: 'command', name: 'vars.add', args: { name: 'fresh', amount: -3 } },
        ],
      },
      ['vars.add'],
    );
    const harness = createTestHarness({ story, plugins: [createVarsExtrasPlugin()] });
    await harness.runtime.start();
    const vars = harness.runtime.capture().execution.vars;
    expect(vars['coins']).toBe(7.5);
    expect(vars['fresh']).toBe(-3);
  });

  it('toggles booleans and copies values', async () => {
    const story = makeStory(
      {
        id: 'toggle-copy',
        variables: { flag: false, original: 'hello' },
        commands: [
          { op: 'command', name: 'vars.toggle', args: { name: 'flag' } },
          { op: 'command', name: 'vars.copy', args: { from: 'original', to: 'echo' } },
        ],
      },
      ['vars.toggle', 'vars.copy'],
    );
    const harness = createTestHarness({ story, plugins: [createVarsExtrasPlugin()] });
    await harness.runtime.start();
    const vars = harness.runtime.capture().execution.vars;
    expect(vars['flag']).toBe(true);
    expect(vars['echo']).toBe('hello');
  });

  it('metadata rejects malformed args at compile time with located diagnostics', () => {
    const diagnostics = checkStory(
      {
        format: 'lp-story-source',
        id: 'bad-args',
        version: 1,
        title: 'bad-args',
        entry: 'main',
        scenes: {
          main: {
            commands: [
              { op: 'command', name: 'vars.random', args: { min: 'x', max: 6, into: 'dice' } },
              { op: 'end' },
            ],
          },
        },
      },
      { customCommands: ['vars.random'], commandMetadata: VARS_EXTRAS_COMMAND_METADATA },
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      severity: 'error',
      path: ['scenes', 'main', 'commands', 0, 'args', 'min'],
    });
    expect(diagnostics[0]?.message).toContain('vars.random');
  });
});
