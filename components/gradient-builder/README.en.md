[简体中文](README.md)

# GradientBuilder · Multi-stop Gradient Builder

Add, remove and drag 2–6 color stops on a visual track, switch between linear and radial gradients, adjust the angle, preview the result on a large canvas, and copy the matching CSS `background` declaration with one click. Built for design-system debugging, background palettes and front-end styling.

## Try it

In Swan Studio, **import only the [src](src) folder** and choose [index.tsx](src/index.tsx) as the entry. Or follow the [local development guide](../../docs/develop.en.md), install locked dependencies, and run `node tools/community.mjs preview gradient-builder` from the repository root, then open `build/gradient-builder.html`.

1. The demo opens on the "Dusk" preset at linear 135°. Pick "Aurora", "Sky" or "Sun" to switch presets; the canvas, track and CSS output update together.
2. Drag a stop handle on the track to move it live. Handles at the 0% and 100% ends stay fully visible, holding still does not jump, and pressing Esc or `pointercancel` during a drag restores the starting position.
3. Focus a stop handle (`role="slider"`): Left/Right move 1%, Shift + Left/Right move 10%, Home/End jump to 0%/100%, and Delete/Backspace removes the stop while keeping at least two.
4. Edit stop colors in the list: the native color picker applies immediately; the hex field commits on Enter or blur, restores the previous value with a message for invalid input such as `#12`, and Esc abandons the draft.
5. Press Add stop to insert a stop at the midpoint of the widest gap (up to six; the button disables at the limit). Remove stops with the delete button (disabled at two stops).
6. Switch Linear / Radial and drag the angle slider (0–360°; the angle is disabled and explained as ignored for radial gradients).
7. Press Copy CSS to copy `background: ...;`. When the clipboard is unavailable, the component falls back to selecting the code and asks for a manual copy.
8. Press Run again in the studio to return to the initial preset.

### Drag and boundary checks

- Hold at a start/end handle and then move: the position changes continuously from the current value instead of jumping to the pointer.
- With two fingers on touch screens only the first `pointerId` is tracked; other pointers are ignored. Handles use `touch-action: none`, while the canvas and track area keep `touch-action: pan-y` so the page still scrolls vertically.
- At 320px the stop list wraps, code wraps, and the page has no horizontal overflow. Every touch target (buttons, handles, inputs) is at least 44 × 44 CSS px.
- Overlapping stops remain individually focusable and editable in the list; delete buttons disable once only two stops remain.

## Use in a page

Keep the relative paths of the three files in [src](src). The component depends only on React; the entry imports [style.css](src/style.css). Neither the component nor the demo makes external requests.

```tsx
import { useState } from 'react'
import { GradientBuilder, type GradientValue } from './src'

export function BannerBackground() {
  const [value, setValue] = useState<GradientValue>({
    type: 'linear',
    angle: 120,
    stops: [
      { color: '#0f172a', position: 0 },
      { color: '#6d28d9', position: 100 },
    ],
  })
  return <GradientBuilder value={value} onChange={setValue} label="Banner background" />
}
```

Named exports: `GradientBuilder`, `GradientBuilderProps`, `GradientValue`, `GradientStop`, `GradientType`, `MIN_STOPS`, `MAX_STOPS`. The default export `Demo` runs without props and owns the presets and local state.

| Prop | Type and contract |
| --- | --- |
| `value` / `defaultValue` | Gradient value: `type` is `linear` or `radial`; `angle` is 0–360 degrees (out-of-range or non-finite values are clamped/rounded, default 0); `stops` holds 2–6 entries of `{ color, position }`. Providing `value` makes it controlled and the prop is authoritative. Colors normalize to lowercase `#rrggbb`, positions clamp to 0–100 with one decimal, invalid colors fall back to `#808080`, fewer than two stops are padded and more than six are truncated. |
| `onChange` | `(value: GradientValue) => void` with a new object whenever color, position, stops, type or angle actually changes. |
| `disabled` | Optional, default `false`. Disables all editing and copy controls while the canvas and code stay readable; ends any active drag when disabled. |
| `label` | Optional heading and region name, default "多色标渐变生成器". Use distinct labels for multiple instances. |

Exported CSS trims redundant decimals: linear gradients use `linear-gradient(${angle}deg, ...)` and radial gradients use `radial-gradient(circle at 50% 50%, ...)`, with stops sorted by position. The track background always uses a left-to-right horizontal gradient for easier position editing. A handle derives its position from the pointer-down position plus movement delta instead of the pointer's absolute position, so it never jumps; only the primary mouse button or first touch is accepted and a single `pointerId` is locked with `setPointerCapture`. Copying selects the visible code and calls `document.execCommand('copy')`; when that fails, the code is focused and selected with a manual-copy message.

## Interaction and verification

- All styles are scoped under `.swan-gradient-builder`; light and dark system themes are supported; 2px focus rings stay fully visible, including handles at 0%/100%; `prefers-reduced-motion: reduce` disables transitions and scaling.
- Stop handles expose `role="slider"` with `aria-valuemin/max/now/valuetext`; notices, invalid color feedback and copy results use `role="status"`.
- Every touch target is at least 44 × 44 CSS px; no page-level horizontal scroll at 320px; two instances keep independent state, drags and feedback.
- Boundary checks: two and six stops, angles 0/360, positions 0/100, empty and non-finite input, disabled state.

Run from the repository root:

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview gradient-builder
```

Check 320 / 378 / 390 / 768 / 1440 CSS px and 200% zoom in light and dark themes, then import `src/` in the studio and press Run again to confirm the initial state.

## Source and license

Original component, interface and color math by lmy-0311, MIT license. No third-party images, fonts or external endpoints are included.
