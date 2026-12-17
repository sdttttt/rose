import { describe, expect, it } from 'vitest';
import {
  createServiceToken,
  schema,
  type CancellationToken,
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
    clock?: FakeClock;
    extraServices?: Array<[import('@rose/plugin-sdk').ServiceToken<unknown>, unknown]>;
    storage?: MemoryStorage;
  } = {},
): { host: PluginHost; storage: MemoryStorage; logger: Logger; clock: FakeClock } {
  const clock = options.clock ?? new FakeClock();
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
  return { host, storage, logger, clock };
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

describe('PluginHost auto-collection', () => {
  it('collects registry disposers without an explicit track()', async () => {
    const token = createServiceToken<string>('auto-collect');
    let hookFired = false;
    const { host } = createHost([
      {
        id: 'auto',
        setup(context) {
          context.hooks.on('some-event', () => {
            hookFired = true;
          });
          context.commands.register('auto.cmd', () => {});
          context.services.provide(token, 'value');
          context.textTransforms.register((line) => line);
          context.services.watch(token, () => {});
        },
      },
    ]);
    await host.setup();
    expect(host.commands.get('auto.cmd')).toBeTypeOf('function');
    expect(host.services.tryGet(token)).toBe('value');
    await host.teardown();
    expect(host.commands.get('auto.cmd')).toBeUndefined();
    expect(host.services.tryGet(token)).toBeUndefined();
    host.hooks.emit('some-event');
    expect(hookFired).toBe(false);
  });

  it('keeps working when a plugin still wraps disposers in track()', async () => {
    const token = createServiceToken<string>('double-dispose');
    const { host } = createHost([
      {
        id: 'explicit',
        setup(context) {
          // Explicit track plus auto-collection runs the disposer twice;
          // registry disposers are idempotent so this stays harmless.
          context.track(context.services.provide(token, 'value'));
        },
      },
    ]);
    await host.setup();
    expect(host.services.tryGet(token)).toBe('value');
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(host.services.tryGet(token)).toBeUndefined();
  });

  it('awaits async disposables in LIFO order', async () => {
    const order: string[] = [];
    const { host } = createHost([
      {
        id: 'async',
        setup(context) {
          context.track(async () => {
            await Promise.resolve();
            order.push('first');
          });
          context.track(() => order.push('sync-middle'));
          context.track(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
            order.push('last');
          });
        },
      },
    ]);
    await host.setup();
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(order).toEqual(['last', 'sync-middle', 'first']);
  });
});

describe('PluginContext.task', () => {
  it('aborts the task signal on teardown and joins the task before disposers', async () => {
    const order: string[] = [];
    let taskSignal: CancellationToken | null = null;
    const { host } = createHost([
      {
        id: 'tasks',
        setup(context) {
          void context.task(async (signal) => {
            taskSignal = signal;
            await new Promise<void>((resolve) => {
              signal.onAbort(() => resolve());
            });
            order.push('task:done');
          });
          context.track(() => order.push('disposer'));
        },
      },
    ]);
    await host.setup();
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(taskSignal?.aborted).toBe(true);
    // The task settled before disposers ran.
    expect(order).toEqual(['task:done', 'disposer']);
  });

  it('continues teardown when a task ignores the abort signal', async () => {
    const { logger, errors } = recordingLogger();
    const clock = new FakeClock();
    const { host } = createHost(
      [
        {
          id: 'stubborn',
          setup(context) {
            void context.task(() => new Promise<void>(() => {}));
          },
        },
      ],
      { logger, clock },
    );
    await host.setup();
    const teardown = host.teardown();
    // FakeClock fires pending timers regardless of due time.
    clock.advance(1);
    await expect(teardown).resolves.toBeUndefined();
    expect(errors.some((entry) => String(entry[0]).includes('did not settle within'))).toBe(true);
  });

  it('still lets awaiting callers see task rejections', async () => {
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'failing',
          setup(context) {
            void context.task(async () => {
              throw new Error('task exploded');
            });
          },
        },
      ],
      { logger },
    );
    await host.setup();
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(errors.some((entry) => String(entry[0]).includes('Plugin task failed: failing'))).toBe(
      true,
    );
  });
});

describe('PluginHost service watch', () => {
  it('notifies watchers that subscribe before the provider runs', async () => {
    const token = createServiceToken<string>('watch-before');
    const seen: string[] = [];
    const { host } = createHost([
      {
        id: 'watcher',
        setup(context) {
          context.services.watch(token, (value) => seen.push(value));
        },
      },
      {
        id: 'provider',
        setup(context) {
          context.services.provide(token, 'ready');
        },
      },
    ]);
    await host.setup();
    expect(seen).toEqual(['ready']);
  });

  it('fires immediately for watchers registered after the service exists', async () => {
    const token = createServiceToken<string>('watch-after');
    const seen: string[] = [];
    const { host } = createHost([
      {
        id: 'provider',
        order: 10,
        setup(context) {
          context.services.provide(token, 'early');
        },
      },
      {
        id: 'watcher',
        order: 20,
        setup(context) {
          context.services.watch(token, (value) => seen.push(value));
        },
      },
    ]);
    await host.setup();
    expect(seen).toEqual(['early']);
  });

  it('isolates watch listener errors from the provider', async () => {
    const token = createServiceToken<string>('watch-error');
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'provider',
          setup(context) {
            context.services.watch(token, () => {
              throw new Error('watch failed');
            });
            context.services.provide(token, 'value');
          },
        },
      ],
      { logger },
    );
    await host.setup();
    expect(errors.some((entry) => String(entry[0]).includes('Service watch error'))).toBe(true);
    expect(host.services.tryGet(token)).toBe('value');
  });
});

describe('PluginHost optional requires', () => {
  it('runs optional consumers after their provider when it exists', async () => {
    const token = createServiceToken<string>('optional-dep');
    const order: string[] = [];
    const { host } = createHost([
      {
        id: 'consumer',
        order: 10,
        requires: { optional: [token] },
        setup() {
          order.push('consumer');
        },
      },
      {
        id: 'provider',
        order: 20,
        setup(context) {
          order.push('provider');
          context.services.provide(token, 'ready');
        },
      },
    ]);
    await host.setup();
    expect(order).toEqual(['provider', 'consumer']);
  });

  it('runs optional consumers anyway when the provider never appears', async () => {
    const token = createServiceToken<string>('optional-never');
    const ran: string[] = [];
    const { host } = createHost([
      {
        id: 'consumer',
        requires: { optional: [token] },
        setup() {
          ran.push('consumer');
        },
      },
      {
        id: 'other',
        setup() {
          ran.push('other');
        },
      },
    ]);
    await host.setup();
    // The consumer still runs, after the fixpoint gave up on the provider.
    expect(ran).toEqual(['other', 'consumer']);
  });

  it('unlocks a skipped provider when a parked plugin provides its service', async () => {
    const missing = createServiceToken<string>('unlock-root');
    const token = createServiceToken<string>('unlock-leaf');
    const ran: string[] = [];
    const { host } = createHost([
      {
        id: 'leaf',
        requires: [token],
        setup() {
          ran.push('leaf');
        },
      },
      {
        id: 'middle',
        requires: { optional: [missing] },
        setup(context) {
          ran.push('middle');
          context.services.provide(token, 'value');
        },
      },
    ]);
    await host.setup();
    expect(ran).toEqual(['middle', 'leaf']);
  });

  it('warns when a token is declared both required and optional', async () => {
    const token = createServiceToken<string>('ambiguous-dep');
    const { logger, warnings } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'ambiguous',
          requires: { required: [token], optional: [token] },
          setup() {},
        },
      ],
      { logger },
    );
    await host.setup();
    expect(warnings.some((entry) => String(entry[0]).includes('both required and optional'))).toBe(
      true,
    );
  });
});

describe('PluginHost teardown leak check', () => {
  it('warns about services registered outside any plugin scope', async () => {
    const token = createServiceToken<string>('leaky-service');
    const { logger, warnings } = recordingLogger();
    const { host } = createHost([{ id: 'idle', setup() {} }], { logger });
    await host.setup();
    // A rogue registration through the unscoped global view.
    host.services.provide(token, 'rogue');
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(
      warnings.some((entry) =>
        String(entry[0]).includes('Service leaked after teardown: "leaky-service"'),
      ),
    ).toBe(true);
  });

  it('does not warn for host-provided extra services', async () => {
    const token = createServiceToken<string>('extra-leak');
    const { logger, warnings } = recordingLogger();
    const { host } = createHost([{ id: 'idle', setup() {} }], {
      logger,
      extraServices: [[token, 'injected']],
    });
    await host.setup();
    await expect(host.teardown()).resolves.toBeUndefined();
    expect(warnings).toEqual([]);
  });
});

describe('PluginHost dynamic install', () => {
  it('installs a plugin and makes its services available immediately', async () => {
    const token = createServiceToken<string>('dyn-service');
    const { host } = createHost([]);
    await host.setup();
    const result = await host.install({
      id: 'late',
      setup(context) {
        context.services.provide(token, 'late-value');
      },
    });
    expect(result).toEqual({ ok: true, id: 'late' });
    expect(host.services.tryGet(token)).toBe('late-value');
  });

  it('rejects duplicate ids across initial and installed plugins', async () => {
    const { host } = createHost([{ id: 'taken', setup() {} }]);
    await host.setup();
    await expect(host.install({ id: 'taken', setup() {} })).rejects.toThrow(
      'Duplicate plugin id: taken',
    );
  });

  it('rejects unsupported apiVersion declarations', async () => {
    const { host } = createHost([]);
    await host.setup();
    await expect(
      // Cast: the type intentionally only allows 1; simulate a v2 plugin.
      host.install({ id: 'future', apiVersion: 2 as never, setup() {} }),
    ).rejects.toThrow('Unsupported plugin apiVersion');
  });

  it('throws before the host is ready', async () => {
    const { host } = createHost([]);
    await expect(host.install({ id: 'early', setup() {} })).rejects.toThrow('not ready');
  });

  it('reports missing dependencies as a soft skip and allows explicit retry', async () => {
    const token = createServiceToken<string>('dyn-missing');
    const { logger, warnings } = recordingLogger();
    const { host } = createHost([], { logger });
    await host.setup();
    const result = await host.install({
      id: 'late-dep',
      requires: [token],
      setup() {},
    });
    expect(result).toEqual({
      ok: false,
      reason: 'missing-deps',
      id: 'late-dep',
      missing: ['dyn-missing'],
    });
    expect(
      warnings.some((entry) => String(entry[0]).includes('missing required service "dyn-missing"')),
    ).toBe(true);
    // Skipped plugins leave nothing behind.
    expect(host.collectSaveData()).toEqual({});

    // Installing again after the provider shows up is the explicit path.
    await host.install({
      id: 'late-provider',
      setup(context) {
        context.services.provide(token, 'v');
      },
    });
    const retried = await host.install({ id: 'late-dep', requires: [token], setup() {} });
    expect(retried).toEqual({ ok: true, id: 'late-dep' });
  });

  it('rolls back every side effect when setup fails', async () => {
    const token = createServiceToken<string>('dyn-rollback');
    let hookFired = false;
    const { host } = createHost([]);
    await host.setup();
    await expect(
      host.install({
        id: 'broken',
        setup(context) {
          context.hooks.on('dyn-event', () => {
            hookFired = true;
          });
          context.services.provide(token, 'v');
          throw new Error('setup exploded');
        },
      }),
    ).rejects.toThrow('setup exploded');
    expect(host.services.tryGet(token)).toBeUndefined();
    host.hooks.emit('dyn-event');
    expect(hookFired).toBe(false);
    expect(host.collectSaveData()).toEqual({});
    // The id is free again.
    await expect(host.install({ id: 'broken', setup() {} })).resolves.toEqual({
      ok: true,
      id: 'broken',
    });
  });

  it('emits plugin:installed after setup succeeds', async () => {
    const seen: string[] = [];
    const { host } = createHost([]);
    host.hooks.on('plugin:installed', (payload) => seen.push((payload as { id: string }).id));
    await host.setup();
    await host.install({ id: 'announced', setup() {} });
    expect(seen).toEqual(['announced']);
  });
});

describe('PluginHost dynamic uninstall', () => {
  it('removes registrations and runs teardown then disposers', async () => {
    const token = createServiceToken<string>('uninstall-me');
    const order: string[] = [];
    const { host } = createHost([]);
    await host.setup();
    await host.install({
      id: 'gone',
      setup(context) {
        context.services.provide(token, 'v');
        context.hooks.on('some-event', () => {});
        context.commands.register('gone.cmd', () => {});
        context.track(() => order.push('disposer'));
      },
      teardown() {
        order.push('teardown');
      },
    });
    const result = await host.uninstall('gone');
    expect(result).toEqual({ ok: true, id: 'gone', cascaded: [] });
    expect(order).toEqual(['teardown', 'disposer']);
    expect(host.services.tryGet(token)).toBeUndefined();
    expect(host.commands.get('gone.cmd')).toBeUndefined();
    expect(host.collectSaveData()).toEqual({});
  });

  it('reports unknown plugins instead of throwing', async () => {
    const { host } = createHost([]);
    await host.setup();
    expect(await host.uninstall('nobody')).toEqual({
      ok: false,
      reason: 'unknown-plugin',
      id: 'nobody',
    });
  });

  it('refuses while dependents exist and cascades when asked', async () => {
    const token = createServiceToken<string>('shared-dep');
    const { host } = createHost([]);
    await host.setup();
    await host.install({
      id: 'dyn-provider',
      setup(context) {
        context.services.provide(token, 'v');
      },
    });
    await host.install({
      id: 'dyn-consumer',
      setup(context) {
        context.services.get(token);
      },
    });
    const refused = await host.uninstall('dyn-provider');
    expect(refused).toEqual({
      ok: false,
      reason: 'dependents-active',
      id: 'dyn-provider',
      dependents: ['dyn-consumer'],
    });
    // Both plugins are still intact after the refusal.
    expect(host.services.tryGet(token)).toBe('v');

    const cascaded = await host.uninstall('dyn-provider', { cascade: true });
    expect(cascaded).toEqual({ ok: true, id: 'dyn-provider', cascaded: ['dyn-consumer'] });
    expect(host.services.tryGet(token)).toBeUndefined();
    expect(host.collectSaveData()).toEqual({});
  });

  it('emits plugin:uninstalled with the cascade list', async () => {
    const token = createServiceToken<string>('cascade-events');
    const events: Array<{ id: string; cascaded: string[] }> = [];
    const { host } = createHost([]);
    host.hooks.on('plugin:uninstalled', (payload) =>
      events.push(payload as { id: string; cascaded: string[] }),
    );
    await host.setup();
    await host.install({
      id: 'root',
      setup(context) {
        context.services.provide(token, 'v');
      },
    });
    await host.install({
      id: 'leaf',
      setup(context) {
        context.services.get(token);
      },
    });
    await host.uninstall('root', { cascade: true });
    expect(events).toEqual([{ id: 'root', cascaded: ['leaf'] }]);
  });
});

describe('PluginHost fresh-run scope', () => {
  it('fires resets in setup order and disposes their cleanups in reverse', async () => {
    const order: string[] = [];
    const { host } = createHost([
      {
        id: 'a',
        setup(context) {
          context.onFreshRun(() => {
            order.push('reset:a');
            return () => order.push('cleanup:a');
          });
        },
      },
      {
        id: 'b',
        setup(context) {
          context.onFreshRun(() => {
            order.push('reset:b');
            return () => order.push('cleanup:b');
          });
        },
      },
    ]);
    await host.setup();
    host.beginRunScope();
    host.fireFreshRun();
    expect(order).toEqual(['reset:a', 'reset:b']);
    await expect(host.endRunScope()).resolves.toBeUndefined();
    expect(order).toEqual(['reset:a', 'reset:b', 'cleanup:b', 'cleanup:a']);
    // The scope is empty afterwards; ending it again is a no-op.
    await expect(host.endRunScope()).resolves.toBeUndefined();
    expect(order).toEqual(['reset:a', 'reset:b', 'cleanup:b', 'cleanup:a']);
  });

  it('isolates failing resets without blocking the others', async () => {
    const order: string[] = [];
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'bad',
          setup(context) {
            context.onFreshRun(() => {
              throw new Error('reset failed');
            });
          },
        },
        {
          id: 'good',
          setup(context) {
            context.onFreshRun(() => {
              order.push('reset:good');
            });
          },
        },
      ],
      { logger },
    );
    await host.setup();
    host.beginRunScope();
    host.fireFreshRun();
    expect(order).toEqual(['reset:good']);
    expect(
      errors.some((entry) => String(entry[0]).includes('Plugin fresh-run reset failed: bad')),
    ).toBe(true);
  });

  it('keeps running when a cleanup throws', async () => {
    const order: string[] = [];
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'a',
          setup(context) {
            context.onFreshRun(() => () => {
              throw new Error('cleanup failed');
            });
          },
        },
        {
          id: 'b',
          setup(context) {
            context.onFreshRun(() => () => order.push('cleanup:b'));
          },
        },
      ],
      { logger },
    );
    await host.setup();
    host.beginRunScope();
    host.fireFreshRun();
    await expect(host.endRunScope()).resolves.toBeUndefined();
    expect(order).toEqual(['cleanup:b']);
    expect(errors.some((entry) => String(entry[0]).includes('Run scope dispose failed'))).toBe(
      true,
    );
  });

  it('unregisters resets when the plugin tears down', async () => {
    let fired = 0;
    const { host } = createHost([
      {
        id: 'transient',
        setup(context) {
          context.onFreshRun(() => {
            fired += 1;
          });
        },
      },
    ]);
    await host.setup();
    host.beginRunScope();
    host.fireFreshRun();
    expect(fired).toBe(1);
    await host.teardown();
    host.beginRunScope();
    host.fireFreshRun();
    expect(fired).toBe(1);
  });
});

describe('PluginHost save data schema', () => {
  it('skips restore when save data fails the schema, keeping valid restores', async () => {
    const restored: JsonValue[] = [];
    const { logger, errors } = recordingLogger();
    const { host } = createHost(
      [
        {
          id: 'schema-gate',
          setup() {},
          saveDataSchema: schema.object({ v: schema.number() }, { allowUnknownFields: true }),
          restoreSaveData: (data) => restored.push(data),
        },
      ],
      { logger },
    );
    await host.setup();
    host.restoreSaveData({ 'schema-gate': { v: 1, extra: 'future' } });
    expect(restored).toEqual([{ v: 1, extra: 'future' }]);

    host.restoreSaveData({ 'schema-gate': { v: 'one' } });
    expect(restored).toEqual([{ v: 1, extra: 'future' }]);
    expect(errors.some((entry) => String(entry[0]).includes('failed schema validation'))).toBe(
      true,
    );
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
