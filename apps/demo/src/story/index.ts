/**
 * Demo story definition.
 *
 * Scene data lives in plain JSON files under `scenes/` so it can be edited
 * without touching TypeScript. This module only assembles the story: the
 * compiler validates the JSON at startup, so the casts here are safe.
 *
 * Scene notes:
 * - desert: the pilot meets the prince; both choices set variables checked later.
 * - rose: listen to the rose or leave; both paths call the interlude scene.
 * - interlude: small called scene demonstrating `call`/`return`; ends with `return`.
 * - fox: the taming choice sets `tamed`, which changes the ending lines.
 */

import { defineStory, type SourceCommand } from '@rose/bootstrap-web';
import desertScene from './scenes/desert.json';
import foxScene from './scenes/fox.json';
import interludeScene from './scenes/interlude.json';
import roseScene from './scenes/rose.json';

export const story = defineStory({
  format: 'lp-story-source',
  id: 'rose-demo',
  version: 1,
  title: '小王子 · 星之章',
  design: { width: 1920, height: 1080 },
  entry: 'desert',
  variables: {
    metPrince: false,
    drewSheep: false,
    stayedWithRose: false,
    tamed: false,
  },
  characters: {
    narrator: { name: '旁白', color: '#9fb3c8' },
    pilot: { name: '飞行员', color: '#e8c07a' },
    prince: { name: '小王子', color: '#ffd166' },
    rose: { name: '玫瑰', color: '#ff9ab3' },
    fox: { name: '狐狸', color: '#f4a261' },
  },
  assets: {
    images: {
      'desert-night': 'assets/images/desert-night.svg',
      'rose-garden': 'assets/images/rose-garden.svg',
      'fox-field': 'assets/images/fox-field.svg',
      prince: 'assets/images/prince.svg',
      rose: 'assets/images/rose.svg',
      fox: 'assets/images/fox.svg',
    },
    audio: {
      'bgm-desert': 'assets/audio/bgm-desert.wav',
      'bgm-rose': 'assets/audio/bgm-rose.wav',
      'bgm-fox': 'assets/audio/bgm-fox.wav',
      'se-choice': 'assets/audio/se-choice.wav',
    },
  },
  scenes: {
    desert: { title: '沙漠', commands: desertScene as SourceCommand[] },
    rose: { title: '玫瑰', commands: roseScene as SourceCommand[] },
    interlude: { title: '风的插曲', commands: interludeScene as SourceCommand[] },
    fox: { title: '狐狸', commands: foxScene as SourceCommand[] },
  },
});
