/**
 * Opening scene: the pilot meets the prince and chooses how to respond.
 * Both choices set variables that are checked later in the scene.
 */

import type { SourceCommand } from '@rose/bootstrap-web';

export const desertScene: SourceCommand[] = [
  { op: 'audio.bgm', asset: 'bgm-desert', loop: true, fadeMs: 1200 },
  { op: 'bg', asset: 'desert-night', transition: { type: 'fade', durationMs: 900 } },
  { op: 'fade', to: 'clear', durationMs: 700 },
  {
    op: 'show',
    slot: 'prince',
    asset: 'prince',
    at: 'right',
    transition: { type: 'fade', durationMs: 650 },
  },
  { op: 'say', speaker: 'narrator', text: '沙漠的夜里，星星像撒在沙上的盐。' },
  { op: 'say', speaker: 'pilot', text: '喂——有人吗？' },
  { op: 'say', speaker: 'prince', text: '请你……给我画一只羊，好吗？' },
  { op: 'say', speaker: 'pilot', text: '你怎么会一个人在这里？' },
  { op: 'audio.se', asset: 'se-choice', volume: 0.7 },
  {
    op: 'choice',
    prompt: '你要怎么回答？',
    options: [
      {
        id: 'ask',
        text: '先问清楚他是谁',
        body: [
          { op: 'set', variable: 'metPrince', value: { kind: 'lit', value: true } },
          { op: 'say', speaker: 'pilot', text: '你是谁？为什么会在这片没有人的沙漠里？' },
          {
            op: 'say',
            speaker: 'prince',
            text: '我是小王子。我的星球很小，小到只要把椅子挪几步，就能看见日落。',
          },
          {
            op: 'say',
            speaker: 'narrator',
            text: '他说这话的时候，眼睛里有一层很淡的、像星光一样的忧伤。',
          },
        ],
      },
      {
        id: 'sheep',
        text: '先给他画一只羊',
        body: [
          { op: 'set', variable: 'drewSheep', value: { kind: 'lit', value: true } },
          { op: 'say', speaker: 'pilot', text: '好，我给你画。' },
          { op: 'say', speaker: 'narrator', text: '我在纸上画了一只箱子。' },
          {
            op: 'say',
            speaker: 'prince',
            text: '不，我要的不是箱子——我要的是箱子里的那只羊。',
          },
          { op: 'say', speaker: 'pilot', text: '……你真是个奇怪的孩子。' },
        ],
      },
    ],
  },
  {
    op: 'if',
    cond: { kind: 'var', name: 'metPrince' },
    then: [
      {
        op: 'say',
        speaker: 'prince',
        text: '你问了我的名字。作为交换，我带你去看看我的玫瑰。',
      },
    ],
    else: [
      {
        op: 'say',
        speaker: 'prince',
        text: '你一句话也没有问，却愿意为我画画。我带你去看看我的玫瑰。',
      },
    ],
  },
  { op: 'hide', slot: 'prince', transition: { type: 'fade', durationMs: 500 } },
  { op: 'fade', to: 'cover', durationMs: 700 },
  { op: 'jump', to: 'rose' },
];
