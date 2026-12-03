import { describe, expect, it, vi } from 'vitest';
import {
  addClass,
  append,
  clear,
  el,
  hasClass,
  on,
  qs,
  qsa,
  remove,
  removeClass,
  setAttr,
  setStyle,
  setText,
  show,
  toggleClass,
} from '../src';

describe('DOM helpers', () => {
  it('queries elements with a scoped root', () => {
    const root = el('div');
    const first = el('span', { className: 'item', text: 'one' });
    const second = el('span', { className: 'item', text: 'two' });
    append(root, first, second);

    expect(qs<HTMLElement>('.item', root)).toBe(first);
    expect(qsa<HTMLElement>('.item', root)).toHaveLength(2);
    expect(qs('.missing', root)).toBeNull();
  });

  it('subscribes and unsubscribes event handlers', () => {
    const button = el('button');
    const handler = vi.fn();
    const off = on(button, 'click', handler);
    button.dispatchEvent(new Event('click'));
    expect(handler).toHaveBeenCalledTimes(1);

    off();
    button.dispatchEvent(new Event('click'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('manages classes', () => {
    const element = el('div');
    addClass(element, 'a', 'b');
    expect(hasClass(element, 'a')).toBe(true);
    expect(hasClass(element, 'c')).toBe(false);

    removeClass(element, 'a');
    expect(hasClass(element, 'a')).toBe(false);
    expect(hasClass(element, 'b')).toBe(true);

    toggleClass(element, 'b');
    expect(hasClass(element, 'b')).toBe(false);
    toggleClass(element, 'b', true);
    expect(hasClass(element, 'b')).toBe(true);
    toggleClass(element, 'b', false);
    expect(hasClass(element, 'b')).toBe(false);
  });

  it('sets styles through CSS properties', () => {
    const element = el('div');
    setStyle(element, { color: 'red', '--custom': '12px' });
    expect(element.style.color).toBe('red');
    expect(element.style.getPropertyValue('--custom')).toBe('12px');
  });

  it('sets text safely and manages attributes', () => {
    const element = el('div');
    setText(element, '<strong>text</strong>');
    expect(element.textContent).toBe('<strong>text</strong>');
    expect(element.querySelector('strong')).toBeNull();

    setAttr(element, 'title', 'hello');
    expect(element.getAttribute('title')).toBe('hello');
    setAttr(element, 'title', null);
    expect(element.hasAttribute('title')).toBe(false);
  });

  it('shows and hides elements with the hidden attribute', () => {
    const element = el('div');
    show(element, false);
    expect(element.hidden).toBe(true);
    show(element);
    expect(element.hidden).toBe(false);
  });

  it('clears, appends, and removes nodes', () => {
    const parent = el('div');
    const first = el('span');
    const second = el('span');
    append(parent, first, second);
    expect(parent.childNodes).toHaveLength(2);

    clear(parent);
    expect(parent.childNodes).toHaveLength(0);

    append(parent, first);
    remove(first);
    expect(parent.childNodes).toHaveLength(0);
    expect(() => remove(first)).not.toThrow();
  });

  it('creates elements with style options', () => {
    const element = el('div', { style: { opacity: '0.5' } });
    expect(element.style.opacity).toBe('0.5');
  });
});
