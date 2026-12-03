/**
 * Rose scene: listen to the rose or leave. Both paths call the interlude
 * scene and then jump to the fox scene.
 */

import type { SourceCommand } from '@rose/bootstrap-web';

export const roseScene: SourceCommand[] = [
  { op: 'audio.bgm', asset: 'bgm-rose', loop: true, fadeMs: 1000 },
  { op: 'bg', asset: 'rose-garden', transition: { type: 'none' } },
  { op: 'fade', to: 'clear', durationMs: 700 },
  {
    op: 'show',
    slot: 'rose',
    asset: 'rose',
    at: 'center',
    transition: { type: 'fade', durationMs: 650 },
  },
  { op: 'say', speaker: 'narrator', text: '第二颗星球上，只有一朵玫瑰。' },
  { op: 'say', speaker: 'rose', text: '你终于来了。风把你的声音吹得很远。' },
  { op: 'say', speaker: 'pilot', text: '她看起来很骄傲。' },
  { op: 'say', speaker: 'rose', text: '骄傲，是因为害怕。你知道的，对吗？' },
  { op: 'audio.se', asset: 'se-choice', volume: 0.7 },
  {
    op: 'choice',
    prompt: '你愿意留下来听她说话吗？',
    options: [
      {
        id: 'stay',
        text: '留下来，听她说完',
        body: [
          { op: 'set', variable: 'stayedWithRose', value: { kind: 'lit', value: true } },
          { op: 'say', speaker: 'pilot', text: '我愿意听。' },
          {
            op: 'say',
            speaker: 'rose',
            text: '谢谢你。有些重要的东西，眼睛是看不见的。',
          },
          { op: 'call', to: 'interlude' },
        ],
      },
      {
        id: 'leave',
        text: '告诉她你还要赶路',
        body: [
          { op: 'say', speaker: 'pilot', text: '我还要去下一颗星球。' },
          { op: 'say', speaker: 'rose', text: '那就去吧。别回头。' },
          {
            op: 'say',
            speaker: 'narrator',
            text: '她这样说的时候，刺微微收拢了一下。',
          },
          { op: 'call', to: 'interlude' },
        ],
      },
    ],
  },
  {
    op: 'if',
    cond: { kind: 'var', name: 'stayedWithRose' },
    then: [
      {
        op: 'say',
        speaker: 'prince',
        text: '你刚才听得很认真。她其实很喜欢有人听她说话。',
      },
    ],
    else: [
      { op: 'say', speaker: 'prince', text: '你走得很快。她还没有说完。' },
      { op: 'say', speaker: 'pilot', text: '有时候，告别比留下更需要勇气。' },
    ],
  },
  { op: 'hide', slot: 'rose', transition: { type: 'fade', durationMs: 500 } },
  { op: 'fade', to: 'cover', durationMs: 700 },
  { op: 'jump', to: 'fox' },
];
