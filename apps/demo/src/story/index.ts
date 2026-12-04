/**
 * Demo story definition: an adaptation of "The Little Prince" (1943), now in
 * the public domain, retold in scene form.
 *
 * Scene data lives in plain JSON files under `scenes/` so it can be edited
 * without touching TypeScript. This module only assembles the story: the
 * compiler validates the JSON at startup, so the casts here are safe.
 *
 * Structure (chapters of the book):
 * - desert  (1-3)  crash landing, meeting the prince, the drawing
 * - b612    (4-6)  asteroid B-612, baobabs, volcanoes, sunsets
 * - rose    (7-8)  the rose arrives, pride and misunderstandings
 * - departure(9)   the rose's farewell
 * - king / vain / tippler / businessman / lamplighter / geographer (10-15)
 * - earth   (16-20) the snake, the rose garden
 * - fox     (21)   taming
 * - well    (22-24) the switchman, the well in the desert
 * - farewell(25-27) the snake's gift, the return to the stars
 * - interlude is a small called scene demonstrating `call`/`return`
 */

import { defineStory, type SourceCommand } from '@rose/bootstrap-web';
import b612Scene from './scenes/b612.json';
import businessmanScene from './scenes/businessman.json';
import desertScene from './scenes/desert.json';
import departureScene from './scenes/departure.json';
import earthScene from './scenes/earth.json';
import farewellScene from './scenes/farewell.json';
import foxScene from './scenes/fox.json';
import geographerScene from './scenes/geographer.json';
import interludeScene from './scenes/interlude.json';
import kingScene from './scenes/king.json';
import lamplighterScene from './scenes/lamplighter.json';
import roseScene from './scenes/rose.json';
import switchmanWellScene from './scenes/well.json';
import tipplerScene from './scenes/tippler.json';
import vainScene from './scenes/vain.json';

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
    king: { name: '国王', color: '#b39ddb' },
    vain: { name: '爱虚荣的人', color: '#f0a35e' },
    tippler: { name: '酒鬼', color: '#d97b6c' },
    merchant: { name: '商人', color: '#7fc8a9' },
    lamplighter: { name: '点灯人', color: '#9fd3ff' },
    geographer: { name: '地理学家', color: '#8fd0c6' },
    snake: { name: '蛇', color: '#9ccc65' },
    switchman: { name: '扳道工', color: '#ffd180' },
  },
  assets: {
    images: {
      'desert-night': 'assets/images/desert-night.svg',
      b612: 'assets/images/b612.svg',
      'rose-garden': 'assets/images/rose-garden.svg',
      'king-planet': 'assets/images/king-planet.svg',
      'vain-planet': 'assets/images/vain-planet.svg',
      'tippler-planet': 'assets/images/tippler-planet.svg',
      'merchant-planet': 'assets/images/merchant-planet.svg',
      'lamplighter-planet': 'assets/images/lamplighter-planet.svg',
      'geographer-planet': 'assets/images/geographer-planet.svg',
      'earth-desert': 'assets/images/earth-desert.svg',
      well: 'assets/images/well.svg',
      'farewell-sky': 'assets/images/farewell-sky.svg',
      'fox-field': 'assets/images/fox-field.svg',
      prince: 'assets/images/prince.svg',
      rose: 'assets/images/rose.svg',
      fox: 'assets/images/fox.svg',
      king: 'assets/images/king.svg',
      vain: 'assets/images/vain.svg',
      tippler: 'assets/images/tippler.svg',
      merchant: 'assets/images/merchant.svg',
      lamplighter: 'assets/images/lamplighter.svg',
      geographer: 'assets/images/geographer.svg',
      snake: 'assets/images/snake.svg',
      switchman: 'assets/images/switchman.svg',
    },
    audio: {
      'bgm-desert': 'assets/audio/bgm-desert.wav',
      'bgm-rose': 'assets/audio/bgm-rose.wav',
      'bgm-fox': 'assets/audio/bgm-fox.wav',
      'bgm-journey': 'assets/audio/bgm-journey.wav',
      'bgm-earth': 'assets/audio/bgm-earth.wav',
      'bgm-farewell': 'assets/audio/bgm-farewell.wav',
      'se-choice': 'assets/audio/se-choice.wav',
    },
  },
  scenes: {
    desert: { title: '沙漠之夜', commands: desertScene as SourceCommand[] },
    b612: { title: 'B-612', commands: b612Scene as SourceCommand[] },
    rose: { title: '玫瑰', commands: roseScene as SourceCommand[] },
    departure: { title: '告别', commands: departureScene as SourceCommand[] },
    interlude: { title: '风的插曲', commands: interludeScene as SourceCommand[] },
    king: { title: '第一颗星球 · 国王', commands: kingScene as SourceCommand[] },
    vain: { title: '第二颗星球 · 爱虚荣的人', commands: vainScene as SourceCommand[] },
    tippler: { title: '第三颗星球 · 酒鬼', commands: tipplerScene as SourceCommand[] },
    businessman: { title: '第四颗星球 · 商人', commands: businessmanScene as SourceCommand[] },
    lamplighter: { title: '第五颗星球 · 点灯人', commands: lamplighterScene as SourceCommand[] },
    geographer: { title: '第六颗星球 · 地理学家', commands: geographerScene as SourceCommand[] },
    earth: { title: '地球 · 沙漠与玫瑰园', commands: earthScene as SourceCommand[] },
    fox: { title: '狐狸', commands: foxScene as SourceCommand[] },
    well: { title: '水井', commands: switchmanWellScene as SourceCommand[] },
    farewell: { title: '星空', commands: farewellScene as SourceCommand[] },
  },
});
