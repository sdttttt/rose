/**
 * Story runtime.
 *
 * One instance owns one compiled story and one active run at a time. The run
 * loop executes instructions until it hits a pending say/choice/wait, then
 * waits for the presenter to settle it. Stopping or restoring cancels the
 * current run before a new one starts.
 */

import {
  cloneJson,
  nullLogger,
  type CancellationToken,
  type CommandHandler,
  type DebugBreakpoint,
  type DebugPendingSummary,
  type DebugSnapshot,
  type DialogueLine,
  type ExecutionSnapshot,
  type HookRegistry,
  type JsonValue,
  type Logger,
  type PendingChoiceView,
  type PendingSnapshot,
  type Plugin,
  type PluginInstallResult,
  type PluginUninstallResult,
  type RuntimeEventPayloads,
  type RuntimeFacade,
  type RuntimeModes,
  type RuntimePolicyName,
  type RuntimePolicyResults,
  type RuntimeStatus,
  type RuntimeStoryInfo,
  type SaveRecordV1,
  type ServiceRegistry,
} from '@rose/plugin-sdk';
import { CancellationSource, MergedCancellationSource } from '../engine/cancellation';
import type { ExecutionState, Pending } from '../engine/state';
import { attachDebugChannel } from '../kernel/debug-channel';
import { ExecutionGate, type GatePoint } from '../kernel/debug-gate';
import { PluginHost } from '../kernel/plugin-host';
import { compileStory } from '../script/compile';
import type { CompiledStory, ResolvedTarget, StoryInput } from '../script/ir';
import type { Expr } from '../script/source';
import type { ExprEngine } from '../script/expr';
import { evaluateExpr, truthy } from '../script/expr';
import { createAudioPlugin } from '../plugins/audio/audio-plugin';
import { createHistoryPlugin } from '../plugins/history/history-plugin';
import { createSavePlugin } from '../plugins/save/save-plugin';
import { createSettingsPlugin } from '../plugins/settings/settings-plugin';
import { RuntimeError } from './errors';
import type { CreateRuntimeOptions } from './options';

// Guards against stories that loop forever without awaiting anything. The
// counter resets whenever the loop settles a pending or awaits a port call,
// so arbitrarily long runs with real waits are safe.
const MAX_SYNC_STEPS = 10_000;

function isCompiledStory(story: StoryInput): story is CompiledStory {
  return story.format === 'lp-story-ir/1';
}

function createExecutionState(story: CompiledStory, sceneId: string): ExecutionState {
  return {
    sceneId,
    pc: 0,
    callStack: [],
    vars: cloneJson(story.variables),
    usedChoices: [],
    visitedScenes: { [sceneId]: 1 },
    pending: null,
    finished: false,
  };
}

function builtinPlugins(): Plugin[] {
  return [createSettingsPlugin(), createAudioPlugin(), createSavePlugin(), createHistoryPlugin()];
}

/** Builds the human-readable pending summary used by `inspect()`. */
function debugPendingSummary(pending: Pending | null): DebugPendingSummary | null {
  if (!pending) return null;
  if (pending.kind === 'say') {
    const speaker = pending.line.speakerName ?? pending.line.speakerId;
    return {
      kind: 'say',
      summary: speaker ? `${speaker}: ${pending.line.text}` : pending.line.text,
    };
  }
  if (pending.kind === 'choice') {
    const options = pending.options.map((option) => option.text).join(' / ');
    return {
      kind: 'choice',
      summary: pending.prompt ? `${pending.prompt} [${options}]` : `[${options}]`,
    };
  }
  if (pending.kind === 'plugin') {
    return { kind: 'plugin', summary: pending.name };
  }
  return { kind: 'wait', summary: `${pending.remainingMs}ms remaining` };
}

/** Default runtime implementation. Created through `createRuntime()`. */
export class Runtime implements RuntimeFacade {
  private readonly compiled: CompiledStory;
  private readonly ports: CreateRuntimeOptions['ports'];
  private readonly logger: Logger;
  private readonly pluginHost: PluginHost;
  private readonly storyInfo: RuntimeStoryInfo;
  private readonly exprEngine: ExprEngine | null;
  // Current run state. Replaced on start/restore.
  private state: ExecutionState | null = null;
  private source: CancellationSource | null = null;
  private runPromise: Promise<void> | null = null;
  /** Tail of the lifecycle queue; setups chain onto it so they cannot interleave. */
  private lifecycleTail: Promise<unknown> = Promise.resolve();
  private modes: RuntimeModes = { auto: false, skip: false };
  private currentStatus: RuntimeStatus = 'idle';
  private destroyed = false;
  /**
   * True while a plugin command handler is in flight. The command is an
   * atomic checkpoint: its pc is already past the instruction, but its
   * effects are not committed yet, so capturing (or restoring over) a
   * half-applied command must fail instead of producing a torn save.
   */
  private commandInFlight = false;
  /** Created lazily by the debug plugin; checked once per run-loop step. */
  private gate: ExecutionGate | null = null;
  private readonly debugSubscribers = new Set<(snapshot: DebugSnapshot) => void>();
  /** Resolves when plugin setup finishes; rejects if a plugin fails to set up. */
  readonly ready: Promise<void>;

  /** Compiles the story if needed, then starts plugin setup in the background. */
  constructor(options: CreateRuntimeOptions) {
    this.compiled = isCompiledStory(options.story) ? options.story : compileStory(options.story);
    this.ports = options.ports;
    this.logger = options.logger ?? nullLogger;
    this.exprEngine = options.exprEngine ?? null;
    this.storyInfo = {
      id: this.compiled.id,
      version: this.compiled.version,
      title: this.compiled.title,
      fingerprint: this.compiled.fingerprint,
    };

    const disabled = new Set(options.disableBuiltins ?? []);
    const plugins = [
      ...builtinPlugins().filter((plugin) => !disabled.has(plugin.id)),
      ...(options.plugins ?? []),
    ];

    this.pluginHost = new PluginHost({
      runtime: this,
      host: {
        clock: this.ports.clock,
        env: this.ports.env,
        storage: this.ports.storage,
        audio: this.ports.audio,
        assets: this.ports.assets,
        wasm: this.ports.wasm ?? null,
      },
      plugins,
      logger: this.logger,
      ...(options.extraServices === undefined ? {} : { extraServices: options.extraServices }),
    });

    // Publish the debug side-channel before plugin setup starts, so the
    // optional debug plugin can find it during `setup(context)`.
    attachDebugChannel(this, {
      jumpToLabel: (sceneId, label) => this.debugJumpToLabel(sceneId, label),
      setVar: (name, value) => this.debugSetVar(name, value),
      step: () => this.debugStep(),
      resume: () => this.debugResume(),
      setBreakpoints: (points) => this.debugSetBreakpoints(points),
      subscribe: (callback) => this.debugSubscribe(callback),
    });

    this.ready = this.pluginHost
      .setup()
      .then(() => {
        this.pluginHost.hooks.emit('runtime:ready');
      })
      .catch((error: unknown) => {
        this.currentStatus = 'error';
        this.logger.error('Runtime setup failed', error);
        throw error;
      });
  }

  get status(): RuntimeStatus {
    return this.currentStatus;
  }

  get story(): RuntimeStoryInfo {
    return this.storyInfo;
  }

  get services(): ServiceRegistry {
    return this.pluginHost.services;
  }

  on(event: string, handler: (payload: unknown) => void): () => void {
    return this.pluginHost.hooks.on(event, handler);
  }

  /** Dispatches a policy event and returns the short-circuit verdict. */
  bail<K extends RuntimePolicyName>(
    event: K,
    payload: RuntimeEventPayloads[K],
  ): RuntimePolicyResults[K] | undefined;
  bail(event: string, payload?: unknown): unknown;
  bail(event: string, payload?: unknown): unknown {
    const hooks: HookRegistry = this.pluginHost.hooks;
    return hooks.bail(event, payload);
  }

  /** Installs one plugin at runtime; see `RuntimeFacade.installPlugin`. */
  installPlugin(plugin: Plugin): Promise<PluginInstallResult> {
    return this.enqueueLifecycle(async () => {
      this.assertActive();
      await this.ready;
      return this.pluginHost.install(plugin);
    });
  }

  /** Uninstalls a plugin; see `RuntimeFacade.uninstallPlugin`. */
  uninstallPlugin(id: string, options?: { cascade?: boolean }): Promise<PluginUninstallResult> {
    return this.enqueueLifecycle(async () => {
      this.assertActive();
      await this.ready;
      // The in-flight command may belong to the plugin being removed; its
      // handler would keep running while its registrations vanish.
      if (this.commandInFlight) {
        return { ok: false as const, reason: 'command-in-flight' as const, id };
      }
      return this.pluginHost.uninstall(id, options);
    });
  }

  /** Starts a run. The promise resolves when the run ends, not when it begins. */
  async start(sceneId?: string): Promise<void> {
    let run!: Promise<void>;
    await this.enqueueLifecycle(async () => {
      await this.ready;
      this.assertActive();
      await this.stopInternal();

      const scene = sceneId ?? this.compiled.entry;
      if (!this.compiled.scenes[scene]) {
        throw new RuntimeError('E_UNKNOWN_SCENE', `Unknown scene: ${scene}`);
      }

      this.state = createExecutionState(this.compiled, scene);
      this.modes = { auto: false, skip: false };
      this.gate?.reset();
      this.ports.presenter.setModes(this.modes);
      this.currentStatus = 'running';
      // Fresh-run resets fire before story:start; restores never fire them.
      this.pluginHost.beginRunScope();
      this.pluginHost.fireFreshRun();
      this.pluginHost.hooks.emit('story:start', { sceneId: scene, restore: false });
      this.pluginHost.hooks.emit('scene:enter', { sceneId: scene });

      this.source = new CancellationSource();
      const token = this.source.token;
      run = this.runPromise = this.runLoop(token);
    });
    return run;
  }

  stop(): Promise<void> {
    return this.enqueueLifecycle(async () => {
      await this.ready.catch(() => {});
      await this.stopInternal();
    });
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    await this.enqueueLifecycle(async () => {
      if (this.destroyed) return;
      // Wait for setup so teardown cannot race with a plugin that is still starting.
      await this.ready.catch(() => {});
      if (this.destroyed) return;
      await this.stopInternal();
      this.pluginHost.hooks.emit('runtime:destroy');
      await this.pluginHost.teardown();
      this.ports.presenter.cancel();
      this.ports.stage.dispose();
      this.destroyed = true;
      this.currentStatus = 'destroyed';
      this.debugSubscribers.clear();
    });
  }

  setModes(patch: Partial<RuntimeModes>): void {
    this.modes = { ...this.modes, ...patch };
    this.ports.presenter.setModes(this.modes);
    this.pluginHost.hooks.emit('mode:change', { ...this.modes });
  }

  /** Captures the current execution, stage, audio, and plugin state. */
  capture(): SaveRecordV1 {
    if (!this.state) {
      throw new RuntimeError('E_NOT_STARTED', 'Cannot capture a save before the story starts.');
    }
    if (this.commandInFlight) {
      throw new RuntimeError(
        'E_COMMAND_IN_FLIGHT',
        'Cannot capture a save while a plugin command is still running.',
      );
    }
    const pluginData = this.pluginHost.collectSaveData();
    const stage = this.ports.stage.capture();
    const pluginStage = this.pluginHost.collectStageState();
    return {
      format: 'lp-save',
      schemaVersion: 1,
      savedAt: this.ports.clock.now(),
      story: { ...this.storyInfo },
      execution: this.snapshotExecution(this.state),
      stage: pluginStage === undefined ? stage : { ...stage, pluginStage },
      audio: this.ports.audio.capture(),
      ...(Object.keys(pluginData).length === 0 ? {} : { pluginData }),
    };
  }

  /** Read-only execution snapshot for debugging tools; never throws. */
  inspect(): DebugSnapshot {
    const paused = this.gate?.isPaused() ?? false;
    const state = this.state;
    if (!state) {
      return {
        status: this.currentStatus,
        paused,
        sceneId: null,
        pc: -1,
        callStack: [],
        vars: {},
        pending: null,
      };
    }
    return {
      status: this.currentStatus,
      paused,
      sceneId: state.sceneId,
      pc: state.pc,
      callStack: state.callStack.map((entry) => ({ ...entry })),
      vars: cloneJson(state.vars),
      pending: debugPendingSummary(state.pending),
    };
  }

  // --- Debug channel implementation; reached through the internal
  // --- side-channel (kernel/debug-channel), not through public API.

  private notifyDebugSubscribers(): void {
    if (this.debugSubscribers.size === 0) return;
    const snapshot = this.inspect();
    for (const subscriber of [...this.debugSubscribers]) subscriber(snapshot);
  }

  /** Resolves breakpoint labels/pcs against the compiled story. */
  private resolveBreakpoints(points: DebugBreakpoint[]): GatePoint[] {
    return points.map((point) => {
      const scene = this.compiled.scenes[point.sceneId];
      if (!scene) {
        throw new RuntimeError('E_UNKNOWN_SCENE', `Unknown scene: ${point.sceneId}`);
      }
      if (point.label !== undefined) {
        const pc = scene.labels[point.label];
        if (pc === undefined) {
          throw new RuntimeError(
            'E_UNKNOWN_LABEL',
            `Unknown label: ${point.sceneId}#${point.label}`,
          );
        }
        return { sceneId: point.sceneId, pc };
      }
      if (point.pc === undefined || point.pc < 0 || point.pc > scene.instructions.length) {
        throw new RuntimeError('E_DEBUG_BREAKPOINT', 'Breakpoint needs a label or an in-range pc.');
      }
      return { sceneId: point.sceneId, pc: point.pc };
    });
  }

  private ensureGate(): ExecutionGate {
    if (!this.gate) {
      this.gate = new ExecutionGate({
        onPaused: (point) => {
          this.pluginHost.hooks.emit('debug:paused', { ...point });
          this.notifyDebugSubscribers();
        },
      });
    }
    return this.gate;
  }

  private debugJumpToLabel(sceneId: string, label: string): void {
    const scene = this.compiled.scenes[sceneId];
    if (!scene) {
      throw new RuntimeError('E_UNKNOWN_SCENE', `Unknown scene: ${sceneId}`);
    }
    const pc = scene.labels[label];
    if (pc === undefined) {
      throw new RuntimeError('E_UNKNOWN_LABEL', `Unknown label: ${sceneId}#${label}`);
    }
    if (!this.state) {
      throw new RuntimeError('E_NOT_STARTED', 'Cannot jump before the story starts.');
    }
    // Debug jumps discard pending work; the presenter settles it against the
    // new pc when the player next interacts.
    this.state.pending = null;
    this.gotoTarget({ scene: sceneId, pc });
    this.notifyDebugSubscribers();
  }

  private debugSetVar(name: string, value: JsonValue): void {
    if (!this.state) {
      throw new RuntimeError('E_NOT_STARTED', 'Cannot set variables before the story starts.');
    }
    if (name.length === 0) {
      throw new RuntimeError('E_DEBUG_VAR', 'Variable name must not be empty.');
    }
    this.state.vars[name] = cloneJson(value);
    this.pluginHost.hooks.emit('debug:vars', { name, value: cloneJson(value) });
    this.notifyDebugSubscribers();
  }

  private debugStep(): void {
    if (!this.gate?.isPaused()) {
      throw new RuntimeError(
        'E_DEBUG_NOT_PAUSED',
        'Cannot step: the run is not paused at a breakpoint.',
      );
    }
    this.gate.stepOnce();
  }

  private debugResume(): void {
    this.gate?.resume();
    this.notifyDebugSubscribers();
  }

  private debugSetBreakpoints(points: DebugBreakpoint[]): void {
    const resolved = this.resolveBreakpoints(points);
    this.ensureGate().setBreakpoints(resolved);
    this.notifyDebugSubscribers();
  }

  private debugSubscribe(callback: (snapshot: DebugSnapshot) => void): () => void {
    this.debugSubscribers.add(callback);
    return () => {
      this.debugSubscribers.delete(callback);
    };
  }

  /** Validates and applies a save record, then resumes the run. */
  async restore(record: SaveRecordV1): Promise<void> {
    await this.enqueueLifecycle(async () => {
      await this.ready;
      this.assertActive();
      if (this.commandInFlight) {
        throw new RuntimeError(
          'E_COMMAND_IN_FLIGHT',
          'Cannot restore while a plugin command is still running.',
        );
      }
      if (record.format !== 'lp-save' || record.schemaVersion !== 1) {
        throw new RuntimeError('E_SAVE_FORMAT', 'Unsupported save format.');
      }
      if (record.story.id !== this.compiled.id) {
        throw new RuntimeError('E_SAVE_STORY', 'This save belongs to another story.');
      }
      if (record.story.fingerprint !== this.compiled.fingerprint) {
        this.logger.warn('Save story fingerprint differs from current story.');
      }
      this.validateExecution(record.execution);

      await this.stopInternal();
      this.currentStatus = 'loading';
      this.pluginHost.hooks.emit('load:before', { storyId: this.compiled.id });

      this.state = {
        sceneId: record.execution.sceneId,
        pc: record.execution.pc,
        callStack: record.execution.callStack.map((entry) => ({ ...entry })),
        vars: cloneJson(record.execution.vars),
        usedChoices: [...record.execution.usedChoices],
        visitedScenes: { ...record.execution.visitedScenes },
        pending: this.pendingFromSnapshot(record.execution.pending),
        finished: record.execution.finished,
      };
      this.modes = { auto: false, skip: false };
      this.ports.presenter.setModes(this.modes);
      // A restored run gets its own scope, but fresh-run resets stay silent:
      // the restored state must not be clobbered by per-run reset logic.
      this.pluginHost.beginRunScope();

      await this.ports.stage.apply(record.stage, { instant: true });
      await this.ports.audio.restore(record.audio);
      this.pluginHost.restoreSaveData(record.pluginData ?? {});
      // Plugin stage slices apply after plugin data (a slice may depend on
      // it) and before story:start, whose fresh-run reset handlers must gate
      // on the restore flag to avoid clobbering the restored slices.
      await this.pluginHost.applyStageState(record.stage);
      this.pluginHost.hooks.emit('load:after', { storyId: this.compiled.id });

      if (this.state.finished) {
        this.currentStatus = 'finished';
        return;
      }

      this.pluginHost.hooks.emit('story:start', {
        sceneId: this.state.sceneId,
        restore: true,
      });
      this.currentStatus = 'running';
      this.source = new CancellationSource();
      const token = this.source.token;
      this.runPromise = this.runLoop(token);
      // restore() resolves here per its contract; run errors surface through
      // the runtime:error hook and status, so silence the duplicate rejection.
      void this.runPromise.catch(() => {});
    });
  }

  private assertActive(): void {
    if (this.destroyed) {
      throw new RuntimeError('E_DESTROYED', 'Runtime has been destroyed.');
    }
  }

  /**
   * Runs one lifecycle setup, queued behind any in-flight one. The slot frees
   * when the setup settles — runs themselves are never awaited here — so a
   * queued transition cannot observe or overwrite another's half-applied state.
   */
  private enqueueLifecycle<T>(setup: () => Promise<T>): Promise<T> {
    const queued = this.lifecycleTail.then(setup, setup);
    this.lifecycleTail = queued.then(
      () => undefined,
      () => undefined,
    );
    return queued;
  }

  /** Cancels the current run and waits until its async work has unwound. */
  private async stopInternal(): Promise<void> {
    const source = this.source;
    this.source = null;
    source?.cancel('stop');
    this.gate?.reset();
    this.ports.presenter.cancel();
    this.ports.audio.stopVoice();
    this.ports.audio.stopSe();
    const running = this.runPromise;
    this.runPromise = null;
    if (running) {
      try {
        await running;
      } catch {
        // The run loop reports its own error through runtime:error.
      }
    }
    // The run is gone: release per-run resources (fresh-run cleanups).
    await this.pluginHost.endRunScope();
    if (
      this.currentStatus !== 'idle' &&
      this.currentStatus !== 'error' &&
      this.currentStatus !== 'destroyed'
    ) {
      this.currentStatus = 'stopped';
    }
  }

  /** Main loop: settle pending work first, otherwise execute one instruction. */
  private async runLoop(token: CancellationToken): Promise<void> {
    let steps = 0;
    try {
      while (!token.aborted && this.state && !this.state.finished) {
        if (this.state.pending) {
          await this.settlePending(token);
          // Settling awaited the presenter, so the loop yielded: restart the
          // synchronous-step count.
          steps = 0;
          continue;
        }
        if (this.gate) {
          const point: GatePoint = { sceneId: this.state.sceneId, pc: this.state.pc };
          await this.gate.awaitAllowance(point, token);
          if (token.aborted) break;
        }
        const synchronous = await this.executeNext(token);
        // Only instructions that completed without awaiting keep the count
        // alive; any step that awaits a port gives the loop a yield point.
        steps = synchronous ? steps + 1 : 0;
        if (steps > MAX_SYNC_STEPS) {
          throw new RuntimeError('E_INFINITE_LOOP', 'Story exceeded the synchronous step limit.');
        }
      }
      if (token.aborted) {
        if (this.currentStatus !== 'stopped' && this.currentStatus !== 'destroyed') {
          this.currentStatus = 'stopped';
        }
        return;
      }
      if (this.state?.finished) {
        this.currentStatus = 'finished';
        this.pluginHost.hooks.emit('story:end', { sceneId: this.state.sceneId });
      }
    } catch (error) {
      if (token.aborted) return;
      this.currentStatus = 'error';
      this.logger.error('Runtime error', error);
      this.pluginHost.hooks.emit('runtime:error', error);
      throw error;
    }
  }

  /** Waits for the presenter to resolve the current pending say/choice/wait. */
  private async settlePending(token: CancellationToken): Promise<void> {
    const state = this.state;
    if (!state?.pending) return;
    const pending = state.pending;

    if (pending.kind === 'say') {
      this.currentStatus = 'waiting';
      const outcome = await this.ports.presenter.say(pending.line, {
        token,
        instant: pending.instant,
        ...(pending.allowSkip === undefined ? {} : { allowSkip: pending.allowSkip }),
      });
      if (token.aborted) return;
      this.ports.audio.stopVoice();
      if (outcome === 'abort') {
        state.pending = null;
        return;
      }
      state.pending = null;
      this.currentStatus = 'running';
      return;
    }

    if (pending.kind === 'plugin') {
      // A parked interaction re-runs its handler (also on the restore path,
      // where plugin data has already been restored). Saves stay available
      // while it waits — this branch never sets `commandInFlight`.
      this.currentStatus = 'waiting';
      const handler = this.pluginHost.commands.get(pending.name);
      if (!handler) {
        // The interaction's plugin is not loaded; skip rather than stall.
        this.logger.warn(`Interaction handler missing: ${pending.name}; continuing`);
        state.pending = null;
        this.currentStatus = 'running';
        return;
      }
      this.pluginHost.hooks.emit('command:before', { name: pending.name, args: pending.data });
      await handler(pending.data, this.commandContext(token));
      if (token.aborted) {
        state.pending = null;
        return;
      }
      this.pluginHost.hooks.emit('command:after', { name: pending.name, args: pending.data });
      state.pending = null;
      this.currentStatus = 'running';
      return;
    }

    if (pending.kind === 'choice') {
      if (this.modes.auto || this.modes.skip) {
        this.setModes({ auto: false, skip: false });
      }
      this.currentStatus = 'waiting';
      const selectedId = await this.ports.presenter.choose(
        pending.prompt,
        pending.options.map((option) => ({ id: option.id, text: option.text })),
        { token },
      );
      if (token.aborted) return;
      const selected = pending.options.find((option) => option.id === selectedId);
      state.pending = null;
      if (selected) {
        if (!state.usedChoices.includes(selected.id)) state.usedChoices.push(selected.id);
        this.pluginHost.hooks.emit('choice:select', {
          id: selected.id,
          text: selected.text,
        });
        this.gotoTarget(selected.target);
      }
      this.currentStatus = 'running';
      return;
    }

    this.currentStatus = 'waiting';
    await this.ports.presenter.wait(pending.remainingMs, token);
    if (token.aborted) return;
    state.pending = null;
    this.currentStatus = 'running';
  }

  /**
   * Executes one instruction. Returns whether it completed without awaiting:
   * visual and plugin instructions await their port, which yields the loop.
   */
  private async executeNext(token: CancellationToken): Promise<boolean> {
    const state = this.state;
    if (!state) return true;
    const scene = this.compiled.scenes[state.sceneId];
    if (!scene) {
      throw new RuntimeError('E_UNKNOWN_SCENE', `Unknown scene: ${state.sceneId}`);
    }
    if (state.pc < 0 || state.pc >= scene.instructions.length) {
      if (state.callStack.length > 0) {
        const target = state.callStack.pop();
        if (target) this.gotoTarget({ scene: target.sceneId, pc: target.pc });
      } else {
        state.finished = true;
      }
      return true;
    }

    const instruction = scene.instructions[state.pc];
    if (!instruction) return true;

    switch (instruction.op) {
      case 'say': {
        // Advance first, then park the run until the presenter settles the line.
        state.pc += 1;
        const line = this.applyTextTransforms(this.makeLine(instruction), state);
        // Skip mode hands pacing to the presenter; a policy verdict may spare
        // this line. The verdict is decided once here and travels inside the
        // pending snapshot so restores replay the same presentation.
        const skipVetoed =
          this.modes.skip &&
          this.pluginHost.hooks.bail('policy:skip-line', {
            sceneId: state.sceneId,
            pc: state.pc,
            ...(line.speakerName === undefined ? {} : { speaker: line.speakerName }),
            text: line.text,
          }) === false;
        state.pending = {
          kind: 'say',
          line,
          instant: false,
          ...(skipVetoed ? { allowSkip: false } : {}),
        };
        this.pluginHost.hooks.emit('say:show', {
          sceneId: state.sceneId,
          speaker: line.speakerName,
          text: line.text,
          at: this.ports.clock.now(),
        });
        if (line.voice) {
          void this.ports.audio.playVoice(line.voice).catch((error: unknown) => {
            this.logger.warn('Voice playback failed', error);
          });
        }
        return true;
      }
      case 'choice': {
        // Only options that pass `once` and `when` are shown to the player.
        const options: PendingChoiceView[] = [];
        for (const option of instruction.options) {
          if (option.once && state.usedChoices.includes(option.id)) continue;
          if (option.when && !truthy(this.evalExpr(option.when, state.vars))) continue;
          options.push({ id: option.id, text: option.text, target: { ...option.target } });
        }
        state.pc = instruction.endPc;
        if (options.length === 0) {
          this.logger.warn('Choice has no visible options', {
            sceneId: state.sceneId,
            pc: instruction.endPc,
          });
          return true;
        }
        // A policy may reorder or remove visible options by id. Synthetic
        // options are impossible by construction: jump targets come from the
        // story, so a verdict can only ever reference known ids.
        let visible = options;
        const verdict = this.pluginHost.hooks.bail('policy:choice-filter', {
          ...(instruction.prompt === undefined ? {} : { prompt: instruction.prompt }),
          options: options.map((option) => ({ id: option.id, text: option.text })),
        });
        if (verdict !== undefined) {
          const filtered = this.resolveChoiceFilter(verdict, options, state.sceneId);
          if (filtered) visible = filtered;
        }
        state.pending = {
          kind: 'choice',
          ...(instruction.prompt === undefined ? {} : { prompt: instruction.prompt }),
          options: visible,
        };
        this.pluginHost.hooks.emit('choice:show', {
          prompt: instruction.prompt,
          options: visible.map((option) => ({ id: option.id, text: option.text })),
        });
        return true;
      }
      case 'wait': {
        state.pc += 1;
        state.pending = { kind: 'wait', remainingMs: instruction.ms };
        return true;
      }
      case 'set': {
        state.vars[instruction.variable] = this.evalExpr(instruction.value, state.vars);
        state.pc += 1;
        return true;
      }
      case 'branch': {
        if (truthy(this.evalExpr(instruction.cond, state.vars))) {
          state.pc += 1;
        } else {
          this.gotoTarget(instruction.elseTarget);
        }
        return true;
      }
      case 'jump': {
        // Jumping to another scene discards pending return addresses.
        if (instruction.target.scene !== state.sceneId) state.callStack = [];
        this.gotoTarget(instruction.target);
        return true;
      }
      case 'call': {
        state.callStack.push({ sceneId: state.sceneId, pc: state.pc + 1 });
        this.gotoTarget(instruction.target);
        return true;
      }
      case 'return': {
        const target = state.callStack.pop();
        if (!target) {
          state.finished = true;
        } else {
          this.gotoTarget({ scene: target.sceneId, pc: target.pc });
        }
        return true;
      }
      case 'end': {
        state.finished = true;
        return true;
      }
      case 'bg': {
        state.pc += 1;
        await this.ports.stage.background(instruction.asset, instruction.transition, token);
        return false;
      }
      case 'show': {
        state.pc += 1;
        await this.ports.stage.showCharacter(
          instruction.slot,
          instruction.asset,
          {
            ...(instruction.at === undefined ? {} : { at: instruction.at }),
            ...(instruction.transition === undefined ? {} : { transition: instruction.transition }),
          },
          token,
        );
        return false;
      }
      case 'hide': {
        state.pc += 1;
        await this.ports.stage.hideCharacter(instruction.slot, instruction.transition, token);
        return false;
      }
      case 'fade': {
        state.pc += 1;
        await this.ports.stage.fade(
          instruction.to,
          {
            ...(instruction.color === undefined ? {} : { color: instruction.color }),
            ...(instruction.durationMs === undefined ? {} : { durationMs: instruction.durationMs }),
          },
          token,
        );
        return false;
      }
      case 'command': {
        state.pc += 1;
        const handler = this.pluginHost.commands.get(instruction.name);
        if (!handler) {
          // A missing handler is not fatal; the story keeps going.
          this.logger.warn(`Unknown command at runtime: ${instruction.name}`);
          return true;
        }
        // Commands declared `interact` park as a pending snapshot instead:
        // settling re-runs the handler, and saves stay available while the
        // interaction waits (no `commandInFlight` gate).
        if (this.pluginHost.commands.getMetadata(instruction.name)?.interact === true) {
          state.pending = {
            kind: 'plugin',
            name: instruction.name,
            data: cloneJson(instruction.args as JsonValue),
          };
          return true;
        }
        this.pluginHost.hooks.emit('command:before', {
          name: instruction.name,
          args: instruction.args,
        });
        // The handler runs as an atomic checkpoint: pc is already past the
        // instruction but its effects are not committed, so saves are
        // rejected until it settles (see `commandInFlight`).
        this.commandInFlight = true;
        try {
          await handler(instruction.args as JsonValue, this.commandContext(token));
        } finally {
          this.commandInFlight = false;
        }
        this.pluginHost.hooks.emit('command:after', {
          name: instruction.name,
          args: instruction.args,
        });
        return false;
      }
      default: {
        const exhaustive: never = instruction;
        throw new RuntimeError(
          'E_INSTRUCTION',
          `Unknown instruction: ${JSON.stringify(exhaustive)}`,
        );
      }
    }
  }

  /** Evaluates through the injected engine when one is configured. */
  private evalExpr(expr: Expr, vars: Readonly<Record<string, JsonValue>>): JsonValue {
    return this.exprEngine ? this.exprEngine.evaluate(expr, vars) : evaluateExpr(expr, vars);
  }

  private makeLine(instruction: { speaker?: string; text: string; voice?: string }): DialogueLine {
    const speakerId = instruction.speaker;
    const definition = speakerId ? this.compiled.characters[speakerId] : undefined;
    return {
      text: instruction.text,
      ...(speakerId === undefined ? {} : { speakerId }),
      ...(definition === undefined
        ? speakerId === undefined
          ? {}
          : { speakerName: speakerId }
        : {
            speakerName: definition.name,
            ...(definition.color === undefined ? {} : { speakerColor: definition.color }),
          }),
      ...(instruction.voice === undefined ? {} : { voice: instruction.voice }),
    };
  }

  /** Runs plugin text transformers; a failing or empty transform is skipped. */
  private applyTextTransforms(line: DialogueLine, state: ExecutionState): DialogueLine {
    if (this.pluginHost.textTransforms === undefined) return line;
    return this.pluginHost.textTransforms.apply(line, {
      sceneId: state.sceneId,
      pc: state.pc,
      vars: state.vars,
    });
  }

  /**
   * Validates a `policy:choice-filter` verdict: it must be a non-empty array
   * of known option ids without duplicates, and may only reorder or remove
   * entries. Anything else logs a warning and keeps the original set — an
   * empty verdict would park the run on a choice with no options at all.
   */
  private resolveChoiceFilter(
    verdict: string[],
    options: PendingChoiceView[],
    sceneId: string,
  ): PendingChoiceView[] | null {
    if (!Array.isArray(verdict)) {
      this.logger.warn('Choice filter verdict must be an array of option ids; keeping all options');
      return null;
    }
    const byId = new Map(options.map((option) => [option.id, option]));
    const seen = new Set<string>();
    const filtered: PendingChoiceView[] = [];
    for (const id of verdict) {
      const option = typeof id === 'string' ? byId.get(id) : undefined;
      if (!option || seen.has(option.id)) {
        this.logger.warn(
          'Choice filter verdict contains an unknown or duplicate id; keeping all options',
          {
            sceneId,
          },
        );
        return null;
      }
      seen.add(option.id);
      filtered.push(option);
    }
    if (filtered.length === 0) {
      this.logger.warn('Choice filter verdict removed every option; keeping all options', {
        sceneId,
      });
      return null;
    }
    return filtered;
  }

  private commandContext(token: CancellationToken) {
    const state = this.state;
    if (!state) throw new RuntimeError('E_NOT_STARTED', 'Runtime has no active state.');
    return {
      signal: token,
      vars: state.vars,
      setVar: (name: string, value: JsonValue) => {
        state.vars[name] = value;
      },
      services: this.pluginHost.services,
      stage: this.ports.stage,
      wait: (ms: number) => this.wait(ms, token),
      task: <T>(run: (signal: CancellationToken) => T | Promise<T>): Promise<T> => {
        // The task signal merges the command signal: when a stop/restore/
        // destroy cancels the run, in-flight command tasks abort and settle
        // instead of hanging the run loop forever.
        const merged = new MergedCancellationSource([token]);
        const promise = Promise.resolve().then(() => run(merged.token)) as Promise<T>;
        promise.catch((error) => {
          this.logger.error('Command task failed', error);
        });
        return promise;
      },
    };
  }

  /** Clock-based wait used by plugin commands; resolves early on abort. */
  private wait(ms: number, token: CancellationToken): Promise<void> {
    return new Promise((resolve) => {
      if (ms <= 0 || token.aborted) {
        resolve();
        return;
      }
      let disposed = false;
      let timer = 0;
      const dispose = (): void => {
        if (disposed) return;
        disposed = true;
        this.ports.clock.clearTimeout(timer);
        off();
        resolve();
      };
      const off = token.onAbort(dispose);
      timer = this.ports.clock.setTimeout(dispose, ms);
    });
  }

  /** Moves to a resolved target and emits scene lifecycle hooks. */
  private gotoTarget(target: ResolvedTarget): void {
    const state = this.state;
    if (!state) return;
    if (target.scene !== state.sceneId) {
      const previous = state.sceneId;
      this.pluginHost.hooks.emit('scene:exit', { sceneId: previous });
      state.sceneId = target.scene;
      state.pc = target.pc;
      state.visitedScenes[target.scene] = (state.visitedScenes[target.scene] ?? 0) + 1;
      this.pluginHost.hooks.emit('scene:enter', { sceneId: target.scene });
      return;
    }
    state.pc = target.pc;
  }

  private snapshotExecution(state: ExecutionState): ExecutionSnapshot {
    return {
      sceneId: state.sceneId,
      pc: state.pc,
      callStack: state.callStack.map((entry) => ({ ...entry })),
      vars: cloneJson(state.vars),
      usedChoices: [...state.usedChoices],
      visitedScenes: { ...state.visitedScenes },
      pending: this.snapshotPending(state.pending),
      finished: state.finished,
    };
  }

  private snapshotPending(pending: Pending | null): PendingSnapshot | null {
    if (!pending) return null;
    if (pending.kind === 'say') {
      return {
        kind: 'say',
        line: { ...pending.line },
        ...(pending.allowSkip === undefined ? {} : { allowSkip: pending.allowSkip }),
      };
    }
    if (pending.kind === 'choice') {
      return {
        kind: 'choice',
        ...(pending.prompt === undefined ? {} : { prompt: pending.prompt }),
        options: pending.options.map((option) => ({
          id: option.id,
          text: option.text,
          target: { ...option.target },
        })),
      };
    }
    if (pending.kind === 'plugin') {
      return { kind: 'plugin', name: pending.name, data: cloneJson(pending.data) };
    }
    return { kind: 'wait', remainingMs: pending.remainingMs };
  }

  private pendingFromSnapshot(pending: PendingSnapshot | null): Pending | null {
    if (!pending) return null;
    if (pending.kind === 'say') {
      return {
        kind: 'say',
        line: { ...pending.line },
        instant: true,
        ...(pending.allowSkip === undefined ? {} : { allowSkip: pending.allowSkip }),
      };
    }
    if (pending.kind === 'choice') {
      for (const option of pending.options) {
        this.validateTarget(option.target);
      }
      return {
        kind: 'choice',
        ...(pending.prompt === undefined ? {} : { prompt: pending.prompt }),
        options: pending.options.map((option) => ({
          id: option.id,
          text: option.text,
          target: { ...option.target },
        })),
      };
    }
    if (pending.kind === 'plugin') {
      return { kind: 'plugin', name: pending.name, data: cloneJson(pending.data) };
    }
    // Unknown pending kinds (for example a newer save format) are dropped
    // with a warning instead of being misread; the run continues from the
    // restored pc.
    this.logger.warn(`Unknown pending kind in save: ${JSON.stringify(pending.kind ?? pending)}`);
    return null;
  }

  private validateExecution(execution: ExecutionSnapshot): void {
    const scene = this.compiled.scenes[execution.sceneId];
    if (!scene) {
      throw new RuntimeError(
        'E_SAVE_SCENE',
        `Save references an unknown scene: ${execution.sceneId}`,
      );
    }
    if (execution.pc < 0 || execution.pc > scene.instructions.length) {
      throw new RuntimeError('E_SAVE_PC', 'Save program counter is out of range.');
    }
    for (const entry of execution.callStack) {
      this.validateTarget({ scene: entry.sceneId, pc: entry.pc });
    }
    if (execution.pending?.kind === 'choice') {
      for (const option of execution.pending.options) this.validateTarget(option.target);
    }
  }

  private validateTarget(target: ResolvedTarget): void {
    const scene = this.compiled.scenes[target.scene];
    if (!scene || target.pc < 0 || target.pc > scene.instructions.length) {
      throw new RuntimeError(
        'E_SAVE_TARGET',
        `Save references an invalid target: ${target.scene}#${target.pc}`,
      );
    }
  }
}

export function createRuntime(options: CreateRuntimeOptions): Runtime {
  return new Runtime(options);
}

export type { CommandHandler };
