/**
 * Fox scene: the taming choice sets `tamed`, which changes the ending lines.
 */

import type { SourceCommand } from '@rose/bootstrap-web';

export const foxScene: SourceCommand[] = [
  { op: 'audio.bgm', asset: 'bgm-fox', loop: true, fadeMs: 1000 },
  { op: 'bg', asset: 'fox-field', transition: { type: 'none' } },
  { op: 'fade', to: 'clear', durationMs: 700 },
  {
    op: 'show',
    slot: 'fox',
    asset: 'fox',
    at: 'left',
    transition: { type: 'fade', durationMs: 650 },
  },
  { op: 'say', speaker: 'narrator', text: '第三颗星球，是一片金色的麦田。' },
  { op: 'say', speaker: 'fox', text: '早上好。' },
  { op: 'say', speaker: 'pilot', text: '早上好。你是谁？' },
  { op: 'say', speaker: 'fox', text: '我是狐狸。你愿意驯服我吗？' },
  { op: 'audio.se', asset: 'se-choice', volume: 0.7 },
  {
    op: 'choice',
    prompt: '你要驯服狐狸吗？',
    options: [
      {
        id: 'tame',
        text: '愿意。',
        body: [
          { op: 'set', variable: 'tamed', value: { kind: 'lit', value: true } },
          { op: 'say', speaker: 'pilot', text: '我愿意。' },
          { op: 'say', speaker: 'fox', text: '那么，请每天在同一时间来。' },
          {
            op: 'say',
            speaker: 'fox',
            text: '如果你下午四点钟来，我从三点钟就会开始感到幸福。',
          },
          {
            op: 'say',
            speaker: 'narrator',
            text: '从那天起，麦田的颜色对小王子有了意义。',
          },
        ],
      },
      {
        id: 'refuse',
        text: '不，我不能留下来。',
        body: [
          { op: 'say', speaker: 'pilot', text: '不，我不能留下来。' },
          { op: 'say', speaker: 'fox', text: '我明白了。' },
          { op: 'say', speaker: 'fox', text: '不过，我还是会记得麦田的颜色。' },
        ],
      },
    ],
  },
  { op: 'say', speaker: 'prince', text: '我必须回去了。' },
  {
    op: 'if',
    cond: { kind: 'var', name: 'tamed' },
    then: [
      {
        op: 'say',
        speaker: 'fox',
        text: '我会记得你。风穿过麦田的时候，我会听见你的脚步。',
      },
      {
        op: 'say',
        speaker: 'narrator',
        text: '小王子笑了。星星对他来说，从此变得不一样。',
      },
    ],
    else: [
      { op: 'say', speaker: 'fox', text: '走吧。有些告别，不需要说再见。' },
      {
        op: 'say',
        speaker: 'narrator',
        text: '小王子转身离开。麦田仍旧金黄，只是少了一个人。',
      },
    ],
  },
  {
    op: 'say',
    speaker: 'narrator',
    text: '如果你看见一个金发的小男孩，请写信告诉我：他回来了。',
  },
  { op: 'end' },
];
