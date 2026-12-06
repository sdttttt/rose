/**
 * Internal side-channel between the Runtime and the optional debug plugin.
 *
 * Plugins only receive the `RuntimeFacade`, but the debug service needs
 * interpreter internals: the execution gate, label resolution, and state
 * mutation. The runtime registers a channel keyed by its own facade here;
 * this module is deliberately not exported from the package index.
 */

import type { DebugBreakpoint, DebugSnapshot, JsonValue, RuntimeFacade } from '@rose/plugin-sdk';

export interface DebugChannel {
  jumpToLabel(sceneId: string, label: string): void;
  setVar(name: string, value: JsonValue): void;
  step(): void;
  resume(): void;
  setBreakpoints(points: DebugBreakpoint[]): void;
  subscribe(callback: (snapshot: DebugSnapshot) => void): () => void;
}

const channels = new WeakMap<RuntimeFacade, DebugChannel>();

/** Registers the channel for one runtime instance. */
export function attachDebugChannel(facade: RuntimeFacade, channel: DebugChannel): void {
  channels.set(facade, channel);
}

/** Returns the channel registered by `runtime`, if any. */
export function getDebugChannel(facade: RuntimeFacade): DebugChannel | undefined {
  return channels.get(facade);
}
