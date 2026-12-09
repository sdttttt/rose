/**
 * SaveRecordV1.meta round-trip.
 *
 * `meta` is a host-level extension field: the core never reads or writes it,
 * but it must survive capture/restore parsing untouched so hosts can attach
 * thumbnails, chapter names, and notes without a schema bump.
 */

import { describe, expect, it } from 'vitest';
import type { SaveRecordV1 } from '@rose/plugin-sdk';
import { createTestHarness } from '../src/testing';
import { DeferredPresenter, makeStory, waitFor } from './helpers';

describe('save record meta field', () => {
  it('ignores meta on capture and accepts it on restore', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story: makeStory('meta-save', [{ op: 'say', text: 'held' }, { op: 'end' }]),
      presenter,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);

    const record: SaveRecordV1 = harness.runtime.capture();
    expect(record.meta).toBeUndefined();

    record.meta = { thumbnail: 'data:image/png;base64,x', chapter: '第一章' };
    presenter.pendingSay?.resolve('advance');
    await running;
    await harness.runtime.restore(record);
    await waitFor(() => presenter.pendingSay !== null);
    expect(record.execution.pending?.kind).toBe('say');
    presenter.pendingSay?.resolve('advance');
    await waitFor(() => harness.runtime.status === 'finished');
  });

  it('keeps meta intact through a storage round-trip', async () => {
    const presenter = new DeferredPresenter();
    const harness = createTestHarness({
      story: makeStory('meta-roundtrip', [{ op: 'say', text: 'held' }, { op: 'end' }]),
      presenter,
    });
    const running = harness.runtime.start();
    await waitFor(() => presenter.pendingSay !== null);
    const record = harness.runtime.capture();
    record.meta = { note: 'before the choice' };

    const parsed = JSON.parse(JSON.stringify(record)) as SaveRecordV1;
    expect(parsed.meta).toEqual({ note: 'before the choice' });
    presenter.pendingSay?.resolve('advance');
    await running;
    await harness.runtime.restore(parsed);
    await waitFor(() => presenter.pendingSay !== null);
    presenter.pendingSay?.resolve('advance');
    await waitFor(() => harness.runtime.status === 'finished');
  });
});
