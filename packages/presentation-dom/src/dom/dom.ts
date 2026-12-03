/**
 * Tiny DOM helpers used by the presentation layer.
 *
 * They intentionally only touch textContent and attributes; story text is
 * never inserted as HTML.
 */

export interface ElOptions {
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
  style?: Record<string, string>;
  dataset?: Record<string, string>;
}

/** Creates an element with common options applied in one call. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElOptions = {},
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (options.className) element.className = options.className;
  if (options.text !== undefined) element.textContent = options.text;
  if (options.attrs) {
    for (const [name, value] of Object.entries(options.attrs)) {
      element.setAttribute(name, value);
    }
  }
  if (options.style) {
    for (const [name, value] of Object.entries(options.style)) {
      element.style.setProperty(name, value);
    }
  }
  if (options.dataset) {
    for (const [name, value] of Object.entries(options.dataset)) {
      element.dataset[name] = value;
    }
  }
  return element;
}

/** Queries one element, optionally scoped to a root. */
export function qs<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T | null {
  return root.querySelector<T>(selector);
}

/** Queries all matching elements as a plain array. */
export function qsa<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T[] {
  return [...root.querySelectorAll<T>(selector)];
}

/** Adds a listener and returns its remover. */
export function on(
  target: EventTarget,
  type: string,
  handler: EventListener,
  options?: AddEventListenerOptions,
): () => void {
  target.addEventListener(type, handler, options);
  return () => {
    target.removeEventListener(type, handler, options);
  };
}

export function addClass(element: Element, ...names: string[]): void {
  element.classList.add(...names);
}

export function removeClass(element: Element, ...names: string[]): void {
  element.classList.remove(...names);
}

export function toggleClass(element: Element, name: string, force?: boolean): void {
  element.classList.toggle(name, force);
}

export function hasClass(element: Element, name: string): boolean {
  return element.classList.contains(name);
}

/** Sets CSS custom properties or normal style properties. */
export function setStyle(element: HTMLElement, styles: Record<string, string>): void {
  for (const [name, value] of Object.entries(styles)) {
    element.style.setProperty(name, value);
  }
}

/** Sets text safely (no HTML parsing). */
export function setText(element: Element, value: string): void {
  element.textContent = value;
}

/** Sets an attribute, or removes it when the value is null. */
export function setAttr(element: Element, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function show(element: HTMLElement, visible = true): void {
  element.hidden = !visible;
}

/** Removes all children. */
export function clear(element: Element): void {
  while (element.firstChild) element.removeChild(element.firstChild);
}

export function append(parent: Element, ...children: Element[]): void {
  for (const child of children) parent.appendChild(child);
}

/** Removes an element if it is attached; safe to call twice. */
export function remove(element: Element): void {
  element.parentNode?.removeChild(element);
}
