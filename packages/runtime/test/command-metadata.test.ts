/**
 * Compile-time command argument validation.
 *
 * Plugins can attach `validateArgs` metadata to command names; the compiler
 * turns reported problems into diagnostics located at the offending args
 * path, so `rose check` catches malformed commands before a run.
 */

import { describe, expect, it } from 'vitest';
import type { CommandMetadata, Plugin } from '@rose/plugin-sdk';
import { schema } from '@rose/plugin-sdk';
import { checkStory, compileStory, StoryCompileError } from '../src/script';
import { createTestHarness } from '../src/testing';
import { makeStory } from './helpers';

/** Metadata simulating what a plugin would expose for its command. */
const demoMetadata: Record<string, CommandMetadata> = {
  'demo.give': {
    summary: 'Adds an amount to a counter.',
    validateArgs(args, report) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        report('args must be an object');
        return;
      }
      const amount = (args as Record<string, unknown>).amount;
      if (typeof amount !== 'number' || !Number.isFinite(amount)) {
        report('amount must be a finite number', { path: ['amount'] });
      }
    },
  },
};

describe('compile-time command args validation', () => {
  it('passes valid args without diagnostics', () => {
    const diagnostics = checkStory(
      makeStory('args-ok', [
        { op: 'command', name: 'demo.give', args: { amount: 3 } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.give'], commandMetadata: demoMetadata },
    );
    expect(diagnostics).toEqual([]);
  });

  it('reports invalid args as errors with the args path', () => {
    const diagnostics = checkStory(
      makeStory('args-bad', [
        { op: 'command', name: 'demo.give', args: { amount: 'three' } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.give'], commandMetadata: demoMetadata },
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      severity: 'error',
      sceneId: 'main',
      path: ['scenes', 'main', 'commands', 0, 'args', 'amount'],
    });
    expect(diagnostics[0]?.message).toContain('demo.give');
    expect(diagnostics[0]?.message).toContain('finite number');
  });

  it('reports non-object args at the args root', () => {
    const diagnostics = checkStory(
      makeStory('args-root', [{ op: 'command', name: 'demo.give', args: 5 }, { op: 'end' }]),
      { customCommands: ['demo.give'], commandMetadata: demoMetadata },
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toEqual(['scenes', 'main', 'commands', 0, 'args']);
  });

  it('rejects the compile when validation reports an error', () => {
    expect(() =>
      compileStory(makeStory('args-throw', [{ op: 'command', name: 'demo.give' }, { op: 'end' }]), {
        customCommands: ['demo.give'],
        commandMetadata: demoMetadata,
      }),
    ).toThrow(StoryCompileError);
  });

  it('ignores commands without metadata', () => {
    const diagnostics = checkStory(
      makeStory('args-none', [
        { op: 'command', name: 'demo.give', args: { whatever: true } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.give'] },
    );
    expect(diagnostics).toEqual([]);
  });

  it('brings metadata from a live plugin registry via getMetadata', async () => {
    const plugin: Plugin = {
      id: 'meta-plugin',
      setup(context) {
        context.track(context.commands.register('demo.give', () => {}, demoMetadata['demo.give']));
      },
    };
    // Compile first (no metadata available in this host step) and start the
    // runtime with the plugin; getMetadata must expose it for tooling.
    const story = compileStory(
      makeStory('meta-registry', [
        { op: 'command', name: 'demo.give', args: { amount: 1 } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.give'], commandMetadata: demoMetadata },
    );
    const harness = createTestHarness({ story, plugins: [plugin] });
    await harness.runtime.start();
    expect(harness.runtime.status).toBe('finished');
  });
});

/** Schema-based metadata: the declarative alternative to validateArgs. */
const schemaMetadata: Record<string, CommandMetadata> = {
  'demo.pay': {
    summary: 'Pays an amount, optionally with a reason.',
    schema: schema.object({
      amount: schema.number({ min: 0 }),
      reason: schema.optional(schema.string({ minLength: 1 })),
    }),
  },
};

describe('schema-based command args validation', () => {
  it('passes valid args without diagnostics', () => {
    const diagnostics = checkStory(
      makeStory('schema-ok', [
        { op: 'command', name: 'demo.pay', args: { amount: 3, reason: 'tip' } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.pay'], commandMetadata: schemaMetadata },
    );
    expect(diagnostics).toEqual([]);
  });

  it('reports rule violations and unknown fields with located paths', () => {
    const diagnostics = checkStory(
      makeStory('schema-bad', [
        { op: 'command', name: 'demo.pay', args: { amount: -1, resn: 'typo' } },
        { op: 'end' },
      ]),
      { customCommands: ['demo.pay'], commandMetadata: schemaMetadata },
    );
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics[0]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      severity: 'error',
      path: ['scenes', 'main', 'commands', 0, 'args', 'amount'],
    });
    expect(diagnostics[1]).toMatchObject({
      code: 'E_COMMAND_ARGS',
      path: ['scenes', 'main', 'commands', 0, 'args', 'resn'],
    });
    expect(diagnostics[1]?.message).toContain('is not a known field');
  });

  it('reports non-object args at the args root', () => {
    const diagnostics = checkStory(
      makeStory('schema-root', [{ op: 'command', name: 'demo.pay', args: 5 }, { op: 'end' }]),
      { customCommands: ['demo.pay'], commandMetadata: schemaMetadata },
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.path).toEqual(['scenes', 'main', 'commands', 0, 'args']);
  });
});
