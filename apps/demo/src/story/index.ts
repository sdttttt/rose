/**
 * Demo story definition.
 *
 * Scenes are small command arrays. The rose scene calls an interlude scene to
 * demonstrate `call`/`return`, then jumps to the fox scene.
 */

import { defineStory } from '@rose/bootstrap-web';
import { desertScene } from './scenes/desert';
import { foxScene } from './scenes/fox';
import { interludeScene } from './scenes/interlude';
import { roseScene } from './scenes/rose';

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
    desert: { title: '沙漠', commands: desertScene },
    rose: { title: '玫瑰', commands: roseScene },
    interlude: { title: '风的插曲', commands: interludeScene },
    fox: { title: '狐狸', commands: foxScene },
  },
});
