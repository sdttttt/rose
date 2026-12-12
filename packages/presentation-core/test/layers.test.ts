import { describe, expect, it } from 'vitest';
import { LayerStack } from '../src/layers';
import { createStageRoot } from './helpers';

describe('LayerStack', () => {
  it('creates the scene wrapper and built-in layers in z order', () => {
    const { root, stage } = createStageRoot();
    const layers = new LayerStack(root, stage);

    // Stage children: the scene wrapper + text/choices/ui/transition layers.
    expect(stage.children).toHaveLength(5);
    expect(layers.scene.dataset.layer).toBe('scene');
    expect(layers.scene.style.zIndex).toBe('5');
    // Visual layers live inside the scene wrapper (the camera transform target).
    expect(layers.scene.children).toHaveLength(3);
    expect(layers.scene.contains(layers.get('bg'))).toBe(true);
    expect(layers.scene.contains(layers.get('cg'))).toBe(true);
    expect(layers.scene.contains(layers.get('chars'))).toBe(true);
    expect(layers.get('bg').dataset.layer).toBe('bg');
    expect(layers.get('bg').style.zIndex).toBe('10');
    expect(layers.get('transition').style.zIndex).toBe('70');
    expect(layers.get('ui').style.zIndex).toBe('60');
    // UI layers stay outside the scene wrapper.
    expect(layers.scene.contains(layers.get('text'))).toBe(false);
    expect(layers.scene.contains(layers.get('choices'))).toBe(false);
  });

  it('creates custom layers with a default or explicit z-index', () => {
    const { root, stage } = createStageRoot();
    const layers = new LayerStack(root, stage);

    const custom = layers.create('effects');
    expect(custom.element.dataset.layer).toBe('effects');
    expect(custom.element.style.zIndex).toBe('80');
    expect(custom.element.classList.contains('lp-layer')).toBe(true);
    expect(stage.contains(custom.element)).toBe(true);

    const interactive = layers.create('interactive', { zIndex: 5, interactive: true });
    expect(interactive.element.style.zIndex).toBe('5');
    expect(interactive.element.classList.contains('lp-layer-interactive')).toBe(true);
  });

  it('rejects duplicate layer names', () => {
    const { root, stage } = createStageRoot();
    const layers = new LayerStack(root, stage);
    expect(() => layers.create('bg')).toThrow('Layer already exists: bg');
    layers.create('custom');
    expect(() => layers.create('custom')).toThrow('Layer already exists: custom');
  });

  it('removes custom layers and reports missing layers', () => {
    const { root, stage } = createStageRoot();
    const layers = new LayerStack(root, stage);
    const custom = layers.create('temporary');
    custom.remove();
    expect(stage.contains(custom.element)).toBe(false);
    expect(() => custom.remove()).not.toThrow();
    expect(() => layers.get('missing' as never)).toThrow('Layer not found: missing');
  });
});
