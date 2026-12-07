# @rose/presentation-gl

Optional WebGL2 stage for the DOM presentation. It renders **backgrounds and
characters** to a canvas placed below the DOM layers; dialogue, choices,
menus, the title screen, and the debug panel remain DOM-native.

## Usage

```ts
import { createWebRuntime } from '@rose/bootstrap-web';
import { createGlPresentationFactory } from '@rose/presentation-gl';

createWebRuntime({
  root,
  story,
  presentation: createGlPresentationFactory(),
});
```

The factory probes for WebGL2 (`canvas.getContext('webgl2')`) when the
presentation is created. On failure it logs a warning and transparently falls
back to `DomStage`, so games stay playable on devices without WebGL2.

## What is covered

- Background transitions: instant swap and dual-slot cross-fade, with the same
  generation-cancellation semantics as the DOM stage.
- Characters: named/percentage slots, scale, flip, z ordering, show/hide
  animations, and the same semantic snapshots (saves stay interchangeable
  between renderers).
- Full-screen fades stay in the DOM (`.lp-transition`) because the canvas sits
  below the text layer and must also block input while covering the stage.

## Known gaps (V1)

- WebGL context loss is not handled (no `webglcontextlost` recovery).
- No post-processing effects; the renderer is a single textured-quad program.
- The `cg` layer has no GL channel yet (the IR has no `cg` instruction).
