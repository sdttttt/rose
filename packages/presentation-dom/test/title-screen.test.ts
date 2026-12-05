import { afterEach, describe, expect, it } from 'vitest';
import { createTitleScreen } from '../src/title-screen';

afterEach(() => {
  document.body.replaceChildren();
});

describe('createTitleScreen', () => {
  it('renders the spec into the DOM', () => {
    const screen = createTitleScreen(
      {
        eyebrow: 'ROSE',
        heading: '测试作品',
        subtitle: '副标题',
        description: '一段介绍',
        hint: '操作提示',
      },
      { onStart: () => undefined },
    );
    document.body.appendChild(screen.element);

    expect(screen.element.className).toBe('lp-start-screen');
    expect(screen.element.textContent).toContain('ROSE');
    expect(screen.element.textContent).toContain('测试作品');
    expect(screen.element.textContent).toContain('副标题');
    expect(screen.element.textContent).toContain('一段介绍');
    expect(screen.element.textContent).toContain('操作提示');

    const button = screen.element.querySelector<HTMLButtonElement>('.lp-start-button');
    expect(button?.textContent).toBe('开始');
    expect(button?.dataset.lpUi).toBe('true');
    const error = screen.element.querySelector<HTMLElement>('.lp-start-error');
    expect(error?.hidden).toBe(true);
  });

  it('fires onStart once, hides itself, and re-arms on show()', () => {
    let starts = 0;
    const screen = createTitleScreen(
      { heading: 'H' },
      {
        onStart: () => {
          starts += 1;
        },
      },
    );
    document.body.appendChild(screen.element);

    const button = screen.element.querySelector<HTMLButtonElement>('.lp-start-button');
    button?.click();
    expect(starts).toBe(1);
    expect(screen.element.hidden).toBe(true);
    expect(button?.disabled).toBe(true);

    button?.click();
    expect(starts).toBe(1);

    screen.show();
    expect(screen.element.hidden).toBe(false);
    expect(button?.disabled).toBe(false);
    button?.click();
    expect(starts).toBe(2);
  });

  it('shows errors that persist across show() until cleared', () => {
    const screen = createTitleScreen({ heading: 'H' }, { onStart: () => undefined });
    document.body.appendChild(screen.element);

    screen.showError('启动失败：boom');
    const error = screen.element.querySelector<HTMLElement>('.lp-start-error');
    expect(error?.hidden).toBe(false);
    expect(error?.textContent).toBe('启动失败：boom');

    // show() re-arms the screen but keeps the message readable.
    screen.hide();
    screen.show();
    expect(error?.hidden).toBe(false);
    expect(screen.element.querySelector<HTMLButtonElement>('.lp-start-button')?.disabled).toBe(
      false,
    );

    screen.clearError();
    expect(error?.hidden).toBe(true);
    expect(error?.textContent).toBe('');
  });

  it('dispose removes the element', () => {
    const screen = createTitleScreen({ heading: 'H' }, { onStart: () => undefined });
    document.body.appendChild(screen.element);
    expect(document.querySelector('.lp-start-screen')).not.toBeNull();
    screen.dispose();
    expect(document.querySelector('.lp-start-screen')).toBeNull();
  });
});
