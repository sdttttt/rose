/**
 * Small called scene used to demonstrate `call`/`return`.
 * It must end with `return` so the caller continues where it left off.
 */

import type { SourceCommand } from '@rose/bootstrap-web';

export const interludeScene: SourceCommand[] = [
  { op: 'say', speaker: 'narrator', text: '风从两颗星球之间穿过，带走了没有说出口的话。' },
  { op: 'wait', ms: 500 },
  { op: 'say', speaker: 'pilot', text: '有时候，沉默也是一种回答。' },
  { op: 'return' },
];
