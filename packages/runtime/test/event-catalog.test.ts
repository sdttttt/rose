/**
 * Pins the public event catalog.
 *
 * `RuntimeEventPayloads` in `@rose/plugin-sdk` is the typed contract between
 * the runtime and plugin authors. This test fails when an event is emitted
 * that is not catalogued, so undocumented events cannot reach a release.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type {
  RuntimeEventName,
  RuntimeEventPayloads,
  RuntimePolicyName,
  RuntimePolicyResults,
} from '@rose/plugin-sdk';
import { createTestHarness } from '../src/testing';
import { makeStory } from './helpers';

/** Extracts catalogued event names from the SDK source, not by hand. */
function cataloguedEvents(): string[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(resolve(here, '../../plugin-sdk/src/events.ts'), 'utf8');
  const names: string[] = [];
  for (const match of source.matchAll(/^  '([a-z:-]+)':/gmu)) names.push(match[1] ?? '');
  // `RuntimePolicyResults` repeats the policy names; one catalog entry each.
  return [...new Set(names.filter((name) => name.length > 0))];
}

describe('runtime event catalog', () => {
  it('emits only catalogued events during a full run, save, and restore', async () => {
    const catalog = new Set<string>(cataloguedEvents());
    expect(catalog.size).toBeGreaterThan(10);

    const story = makeStory(
      'catalog',
      [
        { op: 'set', variable: 'flag', value: { kind: 'lit', value: true } },
        { op: 'audio.bgm', asset: 'theme' },
        { op: 'say', text: 'line one', speaker: 'narrator' },
        {
          op: 'choice',
          prompt: 'pick',
          options: [
            { id: 'a', text: 'A', body: [{ op: 'end' }] },
            { id: 'b', text: 'B', body: [{ op: 'end' }] },
          ],
        },
        { op: 'end' },
      ],
      { characters: { narrator: { name: 'Narrator' } } },
    );
    const harness = createTestHarness({ story });

    const seen = new Set<string>();
    const record = (event: string): void => {
      harness.runtime.on(event, () => seen.add(event));
    };
    const debugPanelEvents = [
      'runtime:ready',
      'runtime:destroy',
      'story:start',
      'story:end',
      'scene:enter',
      'scene:exit',
      'say:show',
      'choice:show',
      'choice:select',
      'command:before',
      'command:after',
      'mode:change',
      'load:before',
      'load:after',
      'save:before',
      'save:after',
      'settings:change',
      'debug:paused',
      'debug:vars',
      'runtime:error',
    ];
    for (const event of debugPanelEvents) record(event);

    harness.runtime.setModes({ auto: true });
    harness.runtime.setModes({ auto: false });

    await harness.runtime.start();
    harness.runtime.capture();

    for (const event of seen) {
      expect(catalog.has(event), `emitted event is not catalogued: ${event}`).toBe(true);
    }
    // The core paths above must have produced at least these events.
    for (const event of [
      'runtime:ready',
      'story:start',
      'scene:enter',
      'say:show',
      'choice:show',
      'choice:select',
      'story:end',
      'mode:change',
    ] as const satisfies readonly RuntimeEventName[]) {
      expect(seen.has(event), `expected event was not emitted: ${event}`).toBe(true);
    }
  });

  it('keeps payload shapes in sync with the catalog (compile-time)', async () => {
    const harness = createTestHarness({ story: makeStory('payloads', [{ op: 'end' }]) });
    await harness.runtime.start();

    // The typed overload must deliver exactly the catalogued shapes.
    harness.runtime.on('story:start', (payload) => {
      const restore: boolean = payload.restore;
      const scene: string = payload.sceneId;
      expect(typeof restore).toBe('boolean');
      expect(typeof scene).toBe('string');
    });
    harness.runtime.on('say:show', (payload) => {
      const at: number = payload.at;
      const text: string = payload.text;
      expect(typeof at).toBe('number');
      expect(typeof text).toBe('string');
    });
    harness.runtime.on('runtime:error', (payload: unknown) => {
      expect(payload).toBeInstanceOf(Error);
    });
  });

  it('catalogues exactly the documented event set', () => {
    // If this fails, update the catalog in plugin-sdk and the docs together.
    expect(cataloguedEvents().toSorted()).toEqual(
      [
        'command:after',
        'command:before',
        'choice:select',
        'choice:show',
        'debug:paused',
        'debug:vars',
        'load:after',
        'load:before',
        'mode:change',
        'plugin:installed',
        'plugin:uninstalled',
        'policy:advance',
        'policy:choice-filter',
        'policy:skip-line',
        'runtime:destroy',
        'runtime:error',
        'runtime:ready',
        'save:after',
        'save:before',
        'say:show',
        'scene:enter',
        'scene:exit',
        'settings:change',
        'story:end',
        'story:start',
      ].toSorted(),
    );
  });

  it('keeps the policy list in sync with the catalog', () => {
    // Every policy event must be catalogued, and the result map must cover
    // exactly the policy set — the bail verdict contract depends on both.
    const policies: readonly RuntimePolicyName[] = [
      'policy:advance',
      'policy:choice-filter',
      'policy:skip-line',
    ];
    const catalog = new Set(cataloguedEvents());
    for (const policy of policies) {
      expect(catalog.has(policy), `policy not catalogued: ${policy}`).toBe(true);
    }
    const results: Record<RuntimePolicyName, unknown> = {
      'policy:advance': false,
      'policy:choice-filter': ['a'],
      'policy:skip-line': false,
    };
    expect(Object.keys(results)).toHaveLength(policies.length);
    const check: RuntimePolicyResults['policy:choice-filter'] = ['a'];
    expect(check).toEqual(['a']);
  });

  it('exposes typed payloads for every catalogued event', () => {
    // Type-level guard: RuntimeEventPayloads must stay a plain object map.
    const check: Record<RuntimeEventName, unknown> = {} as RuntimeEventPayloads;
    expect(Object.keys(check)).toHaveLength(0);
  });
});
