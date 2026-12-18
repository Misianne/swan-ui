[简体中文](README.md)

# CodeDiff · Line-by-line Code Diff Viewer

Compare text before and after a change line by line, with additions and deletions highlighted and both line numbers kept in view. Switch between side-by-side and unified layouts, jump between change blocks, collapse long unchanged runs, and copy the complete updated code with one click. Built for code reviews, config change checks and document version comparisons.

## Try it

In Swan Studio, **import only the [src](src) folder** and choose [index.tsx](src/index.tsx) as the entry. Or follow the [local development guide](../../docs/develop.en.md), install locked dependencies, and run `node tools/community.mjs preview code-diff` from the repository root, then open `build/code-diff.html`.

1. The demo opens in Split view with a local `site.config.ts` sample: changed lines are highlighted, the status area shows "N changes" and `+added / −removed` counts, and a long unchanged run is collapsed into an "Expand N unchanged lines" button.
2. Press Unified to switch to a single-column view (old line, new line, sign, content) and Split to return. The demo toggle "Collapse unchanged lines" switches between collapsed context and showing every line.
3. Press Next / Previous to cycle through every change block: the target block gets a purple bar highlight, the status area announces "Change 2 of N" through `aria-live="polite"`, and the block scrolls into view. Focus the component or any inner button and press `N` / `P` for the same jump.
4. Press the gap button "Expand N unchanged lines" to reveal the collapsed lines; the button becomes "Collapse N unchanged lines". Tab focuses each change block (`tbody`) and each gap button.
5. Press "Copy updated code" to copy the full updated text (including collapsed lines). When the browser blocks the clipboard it shows "Couldn't copy automatically — please select the updated code manually".
6. After switching views or collapsing, press Run again in the studio to return to Split view with collapsing enabled and no active change block.

### Edge checks

- Identical texts: status reads "No differences", Next/Previous are disabled, and all lines stay visible.
- Empty text: both empty shows an empty-state message; an empty `before` produces an all-added diff, and an empty `after` produces an all-deleted diff.
- Mixed line endings: `\r\n`, `\r` and `\n` all split lines and render consistently; a single trailing newline does not add an extra empty line.
- Very long single lines: horizontal scrolling stays inside the code scroller (`.swcd-scroll`, its own positioning context), never the page; on narrow screens Split view scrolls inside the component, and after scrolling sideways `N` / `P` brings the line number and content of a short line back into view.
- Two instances on one page keep independent mode, expanded gaps, jump position and copy feedback; `N` / `P` only affect the focused instance.

## Use in a page

Keep the relative paths of the three files in [src](src). The component depends only on React; the entry imports [style.css](src/style.css). Neither the component nor the demo makes external requests.

```tsx
import { CodeDiff } from './src'

export function Review() {
  return (
    <CodeDiff
      before={oldText}
      after={newText}
      beforeLabel="main"
      afterLabel="feat/diff"
      defaultMode="split"
      collapseUnchanged
      contextLines={3}
    />
  )
}
```

Named exports: `CodeDiff`, `CodeDiffProps`, `CodeDiffMode`, `DiffLine`, `DiffBlock`, `MAX_LCS_CELLS`. The default export `Demo` runs without props and owns the local sample text, collapse toggle and layout.

| Prop | Type and contract |
| --- | --- |
| `before` / `after` | Original / updated text, empty string by default. Lines split on `\r\n`, `\r` and `\n`; one trailing newline adds no extra empty line. |
| `beforeLabel` / `afterLabel` | Side headings (or unified column labels), default "修改前" / "修改后". |
| `mode` / `defaultMode` | View mode: `'split'` or `'unified'`. Without `defaultMode`, wide viewports start in `'split'` and viewports narrower than 640px start in `'unified'` (decided once on mount; an explicit `defaultMode` always wins). Providing `mode` makes it controlled — mode buttons only call `onModeChange`, the prop is authoritative, and the narrow default never overrides it. |
| `onModeChange` | `(mode: CodeDiffMode) => void` when the user switches between split and unified views. |
| `collapseUnchanged` | Whether long unchanged runs collapse, default `true`. When `false`, every line is shown and no gap buttons appear. |
| `contextLines` | Unchanged lines kept around each change while collapsed, default 3, clamped to 0–20; non-finite values use 3. |
| `label` | Optional heading and region name, default "代码差异对比". Use distinct labels for multiple instances. |

The diff trims the common prefix and suffix first, then runs an LCS (longest common subsequence) over the middle to produce equal/delete/insert lines. The LCS table is limited to 1,500,000 cells (`MAX_LCS_CELLS`) so the main thread never stalls; beyond that the middle is shown as "delete all then insert all" and the status area notes the result is approximate. Collapse rules: a leading unchanged run keeps the `contextLines` lines before the first change, a trailing run keeps the `contextLines` lines after the last change, and an internal run keeps `contextLines` on each side of the surrounding changes; the rest collapses into one expandable button. Collapsed lines still count towards copy and block calculations.

Changing `before` / `after` resets expanded gaps, the active block and copy feedback. Changing `collapseUnchanged` or `contextLines` clears expanded gaps as well.

## Interaction and verification

- The root is a focusable `region`; the inner `table` has a `caption` and column headers. Add/delete sign cells hide the symbol from assistive tech and add "新增"/"删除" screen-reader text; every change block `tbody` is focusable with an `aria-label` (block number and added/removed line counts).
- The status area uses `role="status" aria-live="polite" aria-atomic="true"` to announce "N changes", "Change 2 of N", "No differences" and "Nothing to compare"; copy results use a separate `role="status"`.
- On touch (`pointer: coarse`) all buttons, gap toggles and mode switches are at least 44 × 44 CSS px; regular desktop buttons are 40px tall; focus rings are 2px and fully visible. `prefers-reduced-motion: reduce` removes transitions and press scaling and jumps instantly.
- All styles are scoped under `.swan-code-diff` with `--swcd-*` variables. Light and dark themes define separate add/delete backgrounds and inks with 4.5:1 body contrast.
- Copying uses a temporary read-only `textarea` and `document.execCommand('copy')`, never `navigator.clipboard`; failures keep the fallback message and restore focus.
- Horizontal scrolling is confined to `.swcd-scroll`; the page never overflows horizontally and the toolbar wraps at 320px.

Run from the repository root:

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview code-diff
pnpm --dir liquid-glass exec tsc --noEmit -p ../tools/components.tsconfig.json
```

Check 320 / 378 / 390 / 768 / 1440 CSS px and 200% zoom in light and dark themes, then import `src/` in the studio and press Run again to confirm the initial state.

## Source and license

Original component, diff algorithm and interface by lmy-0311, MIT license. No third-party images, fonts or external endpoints are included.
