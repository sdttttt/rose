import { describe, expect, it, vi } from 'vitest';
import { Fragment, jsx, jsxs } from '../src/dom/jsx-runtime';

describe('jsx runtime', () => {
  it('builds an element with class and text children', () => {
    const node = jsx('div', { class: 'lp-toast', children: 'hello' });
    expect(node.tagName).toBe('DIV');
    expect(node.className).toBe('lp-toast');
    expect(node.textContent).toBe('hello');
  });

  it('renders nested elements, arrays, numbers, and skips empty children', () => {
    const node = jsxs('div', {
      children: [
        jsx('span', { children: 'a' }),
        ['x', 3],
        false,
        null,
        undefined,
        true,
        jsx('span', { children: 'b' }),
      ],
    });
    expect(node.textContent).toBe('ax3b');
    expect(node.querySelectorAll('span')).toHaveLength(2);
  });

  it('keeps false values out of the tree but keeps falsy strings', () => {
    const node = jsx('div', { children: '' });
    expect(node.childNodes).toHaveLength(1);
    expect(node.textContent).toBe('');
    const empty = jsx('div', null);
    expect(empty.childNodes).toHaveLength(0);
  });

  it('wires on* props as listeners with lowercase event names', () => {
    const onClick = vi.fn();
    const node = jsx('button', { onClick });
    node.dispatchEvent(new MouseEvent('click'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('sets data attributes, style custom properties, and plain attributes', () => {
    const node = jsx('div', {
      dataset: { lpUi: 'true' },
      style: { '--lp-accent': '#fff' },
      'aria-label': '菜单',
      hidden: true,
      onWeird: 'not-a-function',
    });
    expect(node.dataset.lpUi).toBe('true');
    expect(node.style.getPropertyValue('--lp-accent')).toBe('#fff');
    expect(node.getAttribute('aria-label')).toBe('菜单');
    expect(node.hidden).toBe(true);
    expect(node.getAttribute('onWeird')).toBe('not-a-function');
  });

  it('skips null, undefined, and false attribute values', () => {
    const node = jsx('div', {
      'data-a': null,
      'data-b': undefined,
      'data-c': false,
      'data-d': true,
    });
    expect(node.hasAttribute('data-a')).toBe(false);
    expect(node.hasAttribute('data-b')).toBe(false);
    expect(node.hasAttribute('data-c')).toBe(false);
    expect(node.getAttribute('data-d')).toBe('true');
  });

  it('builds a fragment for shorthand tags', () => {
    const fragment = Fragment({
      children: [jsx('p', { children: 'one' }), jsx('p', { children: 'two' })],
    });
    expect(fragment).toBeInstanceOf(DocumentFragment);
    expect(fragment.querySelectorAll('p')).toHaveLength(2);
  });

  it('supports custom elements through the index fallback', () => {
    const node = jsx('div', { 'data-kind': 'custom-tag' });
    expect(node.dataset.kind).toBe('custom-tag');
  });
});
