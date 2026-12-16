import { describe, expect, it } from 'vitest';
import {
  createServiceToken,
  type JsonValue,
  type Logger,
  type Plugin,
  type PluginContext,
  type RuntimeFacade,
} from '@rose/plugin-sdk';
import { PluginHost } from '../src/kernel/plugin-host';
import { FakeAssets, FakeAudio, FakeClock, FakeEnv, MemoryStorage } from '../src/testing';

function recordingLogger(): {
  logger: Logger;
  warnings: unknown[][];
  errors: unknown[][];
} {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  return {
    warnings,
    errors,
    logger: {
      debug() {},
      info() {},
      warn(...args: unknown[]) {
        warnings.push(args);
      },
      error(...args: unknown[]) {
        errors.push(args);
      },
    },
  };
}

function createHost(
  plugins: Plugin[],
  options: {
    logger?: Logger;
    extraServices?: Array<[import('@rose/plugin-sdk').ServiceToken<unknown>, unknown]>;
    storage?: MemoryStorage;
  } = {},
): { host: PluginHost; storage: MemoryStorage; logger: Logger } {
  const clock = new FakeClock();
  const storage = options.storage ?? new MemoryStorage();
  const logger = options.logger ?? recordingLogger().logger;
  const host = new PluginHost({
    runtime: {} as RuntimeFacade,
    host: {
      clock,
      env: new FakeEnv(),
      storage,
      audio: new FakeAudio(),
      assets: new FakeAssets(),
      wasm: null,
    },
    plugins,
    logger,
    ...(options.extraServices === undefined ? {} : { extraServices: options.extraServices }),
  });
  return { host, storage, logger };
}

describe('PluginHost lifecycle', () => {
  it('sets up in order and tears down in reverse order', async () => {
    const order: string[] = [];
    const make = (id: string, pluginOrder?: number): Plugin => ({
      id,
      ...(pluginOrder === undefined ? {} : { order: pluginOrder }),
      setup(context) {
        order.push(`setup:${id}`);
        context.track(() => order.push(`dispose:${id}`));
      },
      teardown() {
        order.push(`teardown:${id}`);
      },
    });
    const { host } = createHost([make('c', 30), make('a', 10), make('b', 20), make('d')]);
    await host.setup();
    expect(order).toEqual(['setup:a', 'setup:b', 'setup:c', 'setup:d']);

    order.length = 0;
    await host.teardown();
    expect(order).toEqual([
      'teardown:d',
      'dispose:d',
      'teardown:c',
      'dispose:c',
      'teardown:b',
      'dispose:b',
      'teardown:a',
      'dispose:a',
    ]);
  });

  it('is idempotent for setup and teardown', async () => {
    let setups = 0;
    let teardowns = 0;
    const { host } = createHost([
      {
        id: 'once',
        setup() {
          setups += 1;
        },
        teardown() {
          teardowns += 1;
        },
      },
    ]);
    await host.setup();
    await host.setup();
    expect(setups).toBe(1);
    await host.teardown();
    await host.teardown();
    expect(teardowns).toBe(1);
  });

  it('aborts plugin signals before teardown', async () => {
    let context: PluginContext | null = null;
    let abortedAtTeardown: boolean | null = null;
    const { host } = createHost([
      {
        id: 'signal',
        setup(ctx) {
          context = ctx;
        },
        teardown() {
          abortedAtTeardown = context?.signal.aborted ?? null;
        },
      },
    ]);
    await host.setup();
    await host.teardown();
    expect(abortedAtTeardown).toBe(true);
  });

  it('rejects duplicate plugin ids before any setup runs', async () => {
    let setups = 0;
    const { host } = createHost([
      {
        id: 'same',
        setup() {
          setups += 1;
        },
      },
      {
        id: 'same',
        setup() {
          setups += 1;
        },
      },
    ]);
    await expect(host.setup()).rejects.toThrow('Duplicate plugin id: same');
    expect(setups).toBe(0);
  });

  it('rejects plugins declaring an unsupported apiVersion', async () => {
    let setups = 0;
    const { host } = createHost([
      {
        id: 'future',
        // Cast: the type intentionally only allows 1; simulate a v2 plugin.
        apiVersion: 2 as never,
        setup() {
          setups += 1;
        },
      },
      {
        id: 'healthy',
        setup() {
          setups += 1;
        },
      },
    ]);
    await expect(host.setup()).rejects.toThrow(
      'Unsupported plugin apiVersion: future declares 2, this runtime supports 1.',
    );
    // Validation runs before any setup, so nothing was initialized.
    expect(setups).toBe(0);
  });

  it('accepts plugins that declare the supported apiVersion or omit it', async () => {
    const started: string[] = [];
    const { host } = createHost([
      {
        id: 'declared',
        apiVersion: 1,
        setup() {
          started.push('declared');
        },
      },
      {
        id: 'legacy',
        setup() {
          started.push('legacy');
        },
      },
    ]);
    await expect(host.setup()).resolves.toBeUndefined();
    expect(started).toEqual(['declared', 'legacy']);
  });

  it('reports and rejects setup failures', async () => {
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'bad',
          setup() {
            throw new Error('setup failed');
          },
        },
      ],
      { logger },
    );
    await expect(host.setup()).rejects.toThrow('setup failed');
    expect(errors.some((entry) => String(entry[0]).includes('Plugin setup failed: bad'))).toBe(
      true,
    );
  });

  it('continues teardown after a plugin teardown throws', async () => {
    const { logger, errors } = recordingLogger();
    const disposed: string[] = [];
    const { host } = createHost(
      [
        {
          id: 'throwing',
          setup(context) {
            context.track(() => disposed.push('throwing'));
          },
          teardown() {
            throw new Error('teardown failed');
          },
        },
        {
          id: 'healthy',
          setup(context) {
            context.track(() => disposed.push('healthy'));
          },
        },
      ],
      { logger },
    );
    await host.setup();
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(disposed).toEqual(['healthy', 'throwing']);
    expect(
      errors.some((entry) => String(entry[0]).includes('Plugin teardown failed: throwing')),
    ).toBe(true);
  });
});

describe('PluginHost dependency scheduling', () => {
  it('runs a plugin after the provider of its required service regardless of order', async () => {
    const token = createServiceToken<string>('dep-scheduling');
    const order: string[] = [];
    const { host } = createHost([
      {
        id: 'consumer',
        order: 10,
        requires: [token],
        setup() {
          order.push('consumer');
        },
      },
      {
        id: 'provider',
        order: 20,
        setup(context) {
          order.push('provider');
          context.track(context.services.provide(token, 'ready'));
        },
      },
    ]);
    await host.setup();
    expect(order).toEqual(['provider', 'consumer']);
  });

  it('satisfies requires from services provided in the same round', async () => {
    const token = createServiceToken<string>('same-round');
    let seen: string | undefined;
    const { host } = createHost([
      {
        id: 'provider',
        setup(context) {
          context.services.provide(token, 'value');
        },
      },
      {
        id: 'consumer',
        requires: [token],
        setup(context) {
          seen = context.services.get(token);
        },
      },
    ]);
    await host.setup();
    expect(seen).toBe('value');
  });

  it('satisfies requires from extra services', async () => {
    const token = createServiceToken<string>('extra-dep');
    let ran = false;
    const { host } = createHost(
      [
        {
          id: 'consumer',
          requires: [token],
          setup(context) {
            ran = true;
            expect(context.services.get(token)).toBe('injected');
          },
        },
      ],
      { extraServices: [[token as never, 'injected']] },
    );
    await host.setup();
    expect(ran).toBe(true);
  });

  it('skips plugins whose required service is never provided', async () => {
    const token = createServiceToken<string>('never-provided');
    const { logger, warnings } = recordingLogger();
    const ran: string[] = [];
    const { host } = createHost(
      [
        {
          id: 'greedy',
          requires: [token],
          setup() {
            ran.push('greedy');
          },
          collectSaveData: () => ({ v: 1 }),
        },
        {
          id: 'independent',
          setup() {
            ran.push('independent');
          },
        },
      ],
      { logger },
    );
    await host.setup();
    expect(ran).toEqual(['independent']);
    expect(
      warnings.some((entry) =>
        String(entry[0]).includes(
          'Plugin "greedy" skipped: missing required service "never-provided"',
        ),
      ),
    ).toBe(true);
    // Skipped plugins contribute no save data.
    expect(host.collectSaveData()).toEqual({});
    // Teardown still completes for the plugins that ran.
    await expect(host.teardown()).resolves.toBeUndefined();
  });

  it('skips plugins transitively when their provider is skipped', async () => {
    const token = createServiceToken<string>('cascade');
    const missing = createServiceToken<string>('cascade-root');
    const { logger, warnings } = recordingLogger();
    const ran: string[] = [];
    const { host } = createHost(
      [
        {
          id: 'leaf',
          requires: [token],
          setup() {
            ran.push('leaf');
          },
        },
        {
          id: 'middle',
          requires: [missing],
          setup(context) {
            ran.push('middle');
            context.services.provide(token, 'value');
          },
        },
      ],
      { logger },
    );
    await host.setup();
    expect(ran).toEqual([]);
    expect(warnings.some((entry) => String(entry[0]).includes('Plugin "middle" skipped'))).toBe(
      true,
    );
    expect(warnings.some((entry) => String(entry[0]).includes('Plugin "leaf" skipped'))).toBe(true);
  });
});

describe('PluginHost plugin storage', () => {
  it('namespaces plugin storage keys', async () => {
    let context: PluginContext | null = null;
    const { host, storage } = createHost([
      {
        id: 'ns',
        async setup(ctx) {
          context = ctx;
          await ctx.storage.write('key', 'value');
          await ctx.storage.write('other', 'second');
        },
      },
    ]);
    await host.setup();
    expect(await storage.read('plugin:ns:key')).toBe('value');
    expect(await storage.read('key')).toBeNull();
    if (!context) throw new Error('missing context');
    expect((await context.storage.keys()).toSorted()).toEqual(['key', 'other']);
    expect(await context.storage.keys('k')).toEqual(['key']);
    expect(await context.storage.keys('missing')).toEqual([]);
    await context.storage.remove('key');
    expect(await storage.read('plugin:ns:key')).toBeNull();
  });
});

describe('PluginHost registries', () => {
  it('shares services between plugins and cleans them up', async () => {
    const token = createServiceToken<{ value: number }>('test-service');
    let seen: number | null = null;
    const { host } = createHost([
      {
        id: 'provider',
        setup(context) {
          context.track(context.services.provide(token, { value: 7 }));
        },
      },
      {
        id: 'consumer',
        setup(context) {
          seen = context.services.get(token).value;
          expect(context.services.tryGet(token)?.value).toBe(7);
        },
      },
    ]);
    await host.setup();
    expect(seen).toBe(7);
    await host.teardown();
    expect(() => host.services.get(token)).toThrow('Service not provided');
    expect(host.services.tryGet(token)).toBeUndefined();
  });

  it('accepts extra services before plugin setup and rejects duplicate providers', async () => {
    const token = createServiceToken<string>('extra-service');
    const { host } = createHost(
      [
        {
          id: 'reader',
          setup(context) {
            expect(context.services.get(token)).toBe('injected');
          },
        },
      ],
      { extraServices: [[token as never, 'injected']] },
    );
    await host.setup();
    expect(host.services.get(token)).toBe('injected');

    const duplicate = createServiceToken<string>('extra-service');
    const { host: dupHost } = createHost(
      [
        {
          id: 'duplicate',
          setup(context) {
            context.services.provide(duplicate, 'again');
          },
        },
      ],
      { extraServices: [[duplicate as never, 'first']] },
    );
    await expect(dupHost.setup()).rejects.toThrow('Service already provided');
  });

  it('registers commands and rejects duplicate names', async () => {
    const { host } = createHost([
      {
        id: 'commands',
        setup(context) {
          context.track(
            context.commands.register('demo.run', () => {
              /* noop */
            }),
          );
        },
      },
    ]);
    await host.setup();
    expect(host.commands.get('demo.run')).toBeTypeOf('function');

    const { host: duplicate } = createHost([
      {
        id: 'one',
        setup(context) {
          context.commands.register('demo.run', () => {});
        },
      },
      {
        id: 'two',
        setup(context) {
          context.commands.register('demo.run', () => {});
        },
      },
    ]);
    await expect(duplicate.setup()).rejects.toThrow('Command already registered');

    await host.teardown();
    expect(host.commands.get('demo.run')).toBeUndefined();
  });

  it('isolates hook handler errors and clears hooks on teardown', async () => {
    const { logger, errors } = recordingLogger();
    const { host } = createHost([], { logger });
    const calls: string[] = [];
    host.hooks.on('event', () => {
      calls.push('first');
      throw new Error('hook failed');
    });
    host.hooks.on('event', () => calls.push('second'));
    host.hooks.emit('event', 1);
    expect(calls).toEqual(['first', 'second']);
    expect(errors.some((entry) => String(entry[0]).includes('Hook error'))).toBe(true);

    const off = host.hooks.on('other', () => calls.push('other'));
    off();
    host.hooks.emit('other');
    expect(calls).toEqual(['first', 'second']);

    await host.teardown();
    host.hooks.emit('event');
    expect(calls).toEqual(['first', 'second']);
  });

  it('bails on the first handler returning a value and isolates errors', async () => {
    const { logger, errors } = recordingLogger();
    const { host } = createHost([], { logger });
    const calls: string[] = [];
    expect(host.hooks.bail('policy', 1)).toBeUndefined();

    host.hooks.on('policy', (payload) => {
      calls.push('first');
      expect(payload).toBe(1);
      return undefined;
    });
    host.hooks.on('policy', () => {
      calls.push('second');
      throw new Error('bail handler failed');
    });
    host.hooks.on('policy', () => {
      calls.push('third');
      return 'decision';
    });
    host.hooks.on('policy', () => {
      calls.push('fourth');
      return 'never';
    });
    expect(host.hooks.bail('policy', 1)).toBe('decision');
    expect(calls).toEqual(['first', 'second', 'third']);
    expect(errors.some((entry) => String(entry[0]).includes('Hook error'))).toBe(true);

    // Falsy but defined results still settle the dispatch.
    const falsy = createHost([], { logger });
    falsy.host.hooks.on('zero', () => 0);
    falsy.host.hooks.on('zero', () => 'never');
    falsy.host.hooks.on('nothing', () => null);
    expect(falsy.host.hooks.bail('zero')).toBe(0);
    expect(falsy.host.hooks.bail('nothing')).toBeNull();

    // Unsubscribing during a bail dispatch affects the next dispatch only.
    const lateCalls: string[] = [];
    const off = host.hooks.on('late', () => {
      lateCalls.push('first');
      off();
      return 'bailed';
    });
    host.hooks.on('late', () => {
      lateCalls.push('second');
    });
    expect(host.hooks.bail('late')).toBe('bailed');
    expect(lateCalls).toEqual(['first']);
    // The second dispatch only sees the remaining handler.
    expect(host.hooks.bail('late')).toBeUndefined();
    expect(lateCalls).toEqual(['first', 'second']);

    await host.teardown();
    expect(host.hooks.bail('late')).toBeUndefined();
  });
});

describe('PluginHost save data', () => {
  it('collects only defined plugin data and ignores failures', async () => {
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'a',
          setup() {},
          collectSaveData: () => ({ value: 1 }),
        },
        {
          id: 'b',
          setup() {},
          collectSaveData: () => undefined,
        },
        {
          id: 'c',
          setup() {},
          collectSaveData: () => {
            throw new Error('collect failed');
          },
        },
      ],
      { logger },
    );
    await host.setup();
    expect(host.collectSaveData()).toEqual({ a: { value: 1 } });
    expect(errors.some((entry) => String(entry[0]).includes('collectSaveData failed: c'))).toBe(
      true,
    );
  });

  it('restores matching plugin data and ignores failures', async () => {
    const received: JsonValue[] = [];
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'good',
          setup() {},
          restoreSaveData: (data) => received.push(data),
        },
        {
          id: 'bad',
          setup() {},
          restoreSaveData: () => {
            throw new Error('restore failed');
          },
        },
      ],
      { logger },
    );
    await host.setup();
    host.restoreSaveData({ good: { value: 2 }, bad: true, unknown: null });
    expect(received).toEqual([{ value: 2 }]);
    expect(errors.some((entry) => String(entry[0]).includes('restoreSaveData failed: bad'))).toBe(
      true,
    );
  });

  it('returns empty save data after teardown', async () => {
    const { host } = createHost([{ id: 'a', setup() {}, collectSaveData: () => ({ value: 1 }) }]);
    await host.setup();
    await host.teardown();
    expect(host.collectSaveData()).toEqual({});
  });
});
