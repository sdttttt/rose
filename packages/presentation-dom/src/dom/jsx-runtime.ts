/**
 * Dependency-free JSX runtime.
 *
 * TSX in this package compiles down to plain calls into this module
 * (`jsx(tag, props)`), which builds real DOM nodes. There is no framework:
 * no diffing, no reactivity — JSX only builds structure, and hot paths
 * (typewriter, tweens) keep updating nodes directly.
 *
 * Strings become text nodes, never HTML, so story text stays safe by
 * construction. Enable per file with a `@jsxImportSource` pragma comment
 * above the imports.
 */

export type JsxChild = Node | string | number | boolean | null | undefined | JsxChild[];

/** Typed handlers for the common events; others go through the index fallback. */
export type JsxEventHandler<T extends Event = Event> = (event: T) => void;

export interface JsxProps {
  children?: JsxChild;
  /** Class list, written as `class` (JSX reserves `className` spelling confusion). */
  class?: string;
  dataset?: Record<string, string>;
  style?: Record<string, string>;
  onClick?: JsxEventHandler<MouseEvent>;
  onInput?: JsxEventHandler<InputEvent>;
  onChange?: JsxEventHandler<Event>;
  onKeydown?: JsxEventHandler<KeyboardEvent>;
  /** Anything else becomes an attribute; `false`/`null`/`undefined` are skipped. */
  [key: string]: unknown;
}

function appendChild(parent: ParentNode, child: JsxChild): void {
  if (child === false || child === true || child === null || child === undefined) return;
  if (Array.isArray(child)) {
    for (const nested of child) appendChild(parent, nested);
    return;
  }
  // `append` inserts strings as text nodes; it never parses HTML.
  parent.append(typeof child === 'number' ? String(child) : child);
}

function appendChildren(parent: ParentNode, children: JsxProps['children']): void {
  if (children === undefined) return;
  appendChild(parent, Array.isArray(children) ? children : [children]);
}

/** Applies one prop to the element; shared by `jsx` and the event fallback. */
function applyProp(element: HTMLElement, name: string, value: unknown): void {
  if (value === null || value === undefined || value === false) return;
  if (name.startsWith('on') && typeof value === 'function') {
    element.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
  } else if (name === 'dataset' && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, string>)) {
      element.dataset[key] = entry;
    }
  } else if (name === 'style' && typeof value === 'object') {
    for (const [prop, css] of Object.entries(value as Record<string, string>)) {
      element.style.setProperty(prop, css);
    }
  } else {
    element.setAttribute(name, String(value));
  }
}

/** Builds one element: the compile target of every intrinsic JSX tag. */
export function jsx<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: JsxProps | null,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props) {
    const { children, ...rest } = props;
    for (const [name, value] of Object.entries(rest)) {
      applyProp(element, name, value);
    }
    appendChildren(element, children);
  }
  return element;
}

/** Same as `jsx`; the automatic runtime calls it when children are an array. */
export const jsxs = jsx;

/** Builds a detached fragment; the compile target of `<></>`. */
export function Fragment(props: { children?: JsxChild } | null): DocumentFragment {
  const fragment = document.createDocumentFragment();
  appendChildren(fragment, props?.children);
  return fragment;
}

export namespace JSX {
  export interface Element extends HTMLElement {}
  export interface ElementChildrenAttribute {
    children: unknown;
  }
  export interface IntrinsicElements {
    [tag: string]: JsxProps;
  }
}
