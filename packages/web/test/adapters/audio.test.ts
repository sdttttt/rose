import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from '@rose/plugin-sdk';
import { HtmlAudioBackend } from '../../src/adapters/audio';

class TestClock implements Clock {
  private value = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; callback: () => void }>();

  now(): number {
    return this.value;
  }

  setTimeout(callback: () => void, ms: number): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.value + ms, callback });
    return id;
  }

  clearTimeout(id: number): void {
    this.timers.delete(id);
  }

  requestFrame(callback: (time: number) => void): number {
    return this.setTimeout(() => callback(this.value), 16);
  }

  cancelFrame(id: number): void {
    this.clearTimeout(id);
  }

  advance(ms: number): void {
    this.value += ms;
    const due = [...this.timers.entries()]
      .filter(([, timer]) => timer.at <= this.value)
      .toSorted((left, right) => left[1].at - right[1].at);
    for (const [id, timer] of due) {
      if (!this.timers.has(id)) continue;
      this.timers.delete(id);
      timer.callback();
    }
  }
}

class FakeAudioElement {
  src: string;
  loop = false;
  volume = 1;
  currentTime = 0;
  paused = true;
  preload = '';
  onended: (() => void) | null = null;
  readonly play = vi.fn(async () => {
    this.paused = false;
  });
  readonly pause = vi.fn(() => {
    this.paused = true;
  });

  constructor(src = '') {
    this.src = src;
    created.push(this);
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
}

let created: FakeAudioElement[] = [];

const assets = {
  url(assetId: string): string {
    return assetId === 'missing' ? '' : `asset://${assetId}`;
  },
};

function find(assetId: string): FakeAudioElement {
  const element = created.find((candidate) => candidate.src === `asset://${assetId}`);
  if (!element) throw new Error(`Missing audio element for ${assetId}`);
  return element;
}

beforeEach(() => {
  created = [];
  vi.stubGlobal('Audio', FakeAudioElement);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HtmlAudioBackend BGM', () => {
  it('queues background music until unlock', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.playBgm('theme');

    expect(backend.capture()).toEqual({
      bgm: { assetId: 'theme', positionMs: 0, loop: true },
    });
    expect(created.every((element) => element.play.mock.calls.length === 0)).toBe(true);

    await backend.unlock();
    const element = find('theme');
    expect(element.paused).toBe(false);
    expect(element.loop).toBe(true);

    await backend.stopBgm({ fadeMs: 0 });
    expect(element.paused).toBe(true);
    expect(backend.capture()).toEqual({ bgm: null });
  });

  it('captures position, restores seeking, and honors loop flags', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playBgm('theme', { fadeMs: 0, loop: false });

    const element = find('theme');
    element.currentTime = 12.34;
    expect(backend.capture()).toEqual({
      bgm: { assetId: 'theme', positionMs: 12340, loop: false },
    });

    await backend.stopBgm({ fadeMs: 0 });
    expect(backend.capture()).toEqual({ bgm: null });

    await backend.restore({ bgm: { assetId: 'theme2', positionMs: 5000, loop: true } });
    const restored = find('theme2');
    expect(restored.currentTime).toBe(5);
    expect(restored.loop).toBe(true);
    expect(restored.paused).toBe(false);
  });

  it('defers restored BGM until unlock', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.restore({ bgm: { assetId: 'theme', positionMs: 5000, loop: false } });
    expect(created.every((element) => element.play.mock.calls.length === 0)).toBe(true);

    await backend.unlock();
    const element = find('theme');
    expect(element.currentTime).toBe(5);
    expect(element.paused).toBe(false);
  });

  it('clears BGM when restoring an empty snapshot', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playBgm('theme', { fadeMs: 0 });
    const element = find('theme');
    await backend.restore({ bgm: null });
    expect(element.paused).toBe(true);
    expect(backend.capture()).toEqual({ bgm: null });
  });

  it('updates active BGM volume from buses and mute state', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playBgm('theme', { fadeMs: 0 });
    const element = find('theme');
    expect(element.volume).toBe(1);

    backend.setBusVolume('bgm', 0.5);
    expect(element.volume).toBe(0.5);
    backend.setMuted(true);
    expect(element.volume).toBe(0);
    backend.setMuted(false);
    expect(element.volume).toBe(0.5);
    backend.setBusVolume('master', 0.5);
    expect(element.volume).toBe(0.25);
  });

  it('fades BGM out over the requested duration before pausing', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playBgm('theme', { fadeMs: 0 });
    const element = find('theme');
    expect(element.volume).toBe(1);

    await backend.stopBgm({ fadeMs: 100 });
    for (let step = 0; step < 8; step += 1) clock.advance(16);
    expect(element.volume).toBe(0);
    expect(element.paused).toBe(true);
  });
});

describe('HtmlAudioBackend SE and voice', () => {
  it('applies bus volumes to sound effects', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    backend.setBusVolume('master', 0.5);
    backend.setBusVolume('se', 0.5);
    await backend.playSe('click', { volume: 0.5 });
    const element = find('click');
    expect(element.volume).toBeCloseTo(0.125);

    backend.setMuted(true);
    expect(element.volume).toBe(0);
    backend.setMuted(false);
    expect(element.volume).toBeCloseTo(0.125);
  });

  it('limits concurrent sound effects and stops them', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    for (let index = 0; index < 9; index += 1) {
      await backend.playSe(`se-${index}`);
    }
    const oldest = find('se-0');
    expect(oldest.paused).toBe(true);
    expect(find('se-8').paused).toBe(false);

    backend.stopSe();
    for (let index = 1; index < 9; index += 1) {
      expect(find(`se-${index}`).paused).toBe(true);
    }
  });

  it('replaces the active voice line', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playVoice('voice-1');
    const first = find('voice-1');
    expect(first.paused).toBe(false);

    await backend.playVoice('voice-2');
    const second = find('voice-2');
    expect(first.paused).toBe(true);
    expect(second.paused).toBe(false);

    backend.stopVoice();
    expect(second.paused).toBe(true);
  });

  it('ignores missing audio assets', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    const before = created.length;
    await backend.playSe('missing');
    await backend.playVoice('missing');
    expect(created).toHaveLength(before);
  });
});

describe('HtmlAudioBackend lifecycle', () => {
  it('stops playback and ignores calls after dispose', async () => {
    const clock = new TestClock();
    const backend = new HtmlAudioBackend({ assets, clock });
    await backend.unlock();
    await backend.playBgm('theme', { fadeMs: 0 });
    await backend.playSe('click');
    await backend.playVoice('voice');

    backend.dispose();
    expect(find('theme').paused).toBe(true);
    expect(find('click').paused).toBe(true);
    expect(find('voice').paused).toBe(true);
    expect(backend.capture()).toEqual({ bgm: null });

    const before = created.length;
    await backend.playBgm('other');
    expect(created).toHaveLength(before);
  });
});
