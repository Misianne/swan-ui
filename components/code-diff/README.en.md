[简体中文](README.md)

# CodeDiff · Line-by-line Code Diff Viewer

Compare text before and after a change line by line, with additions and deletions highlighted and both line numbers kept in view. Switch between side-by-side and unified layouts, jump between change blocks, collapse long unchanged runs, and copy the complete updated code with one click. Built for code reviews, config change checks and document version comparisons.

## Try it

In Swan Studio, **import only the [src](src) folder** and choose [index.tsx](src/index.tsx) as the entry. Or follow the [local development guide](../../docs/develop.en.md), install locked dependencies, and run `node tools/community.mjs preview code-diff` from the repository root, then open `build/code-diff.html`.

1. Open the local `site.config.ts` demo. It defaults to Unified at viewport widths of 640 CSS px or less and Split on wider screens. The status area shows the number of change blocks and the counts of added and deleted lines.
2. Choose Unified for one column of code with both line numbers, or Split for a side-by-side comparison. Toggle "Collapse unchanged lines" to hide or show long runs of unchanged lines.
3. Press Next / Previous to cycle through every change block: the target block gets a purple bar highlight, the status area announces "Change 2 of N" through `aria-live="polite"`, and the block scrolls into view. Focus the component or any inner button and press `N` / `P` for the same jump.
4. Press the gap button "Expand N unchanged lines" to reveal the collapsed lines; the button becomes "Collapse N unchanged lines". Tab focuses each change block (`tbody`) and each gap button.
5. Press "Copy updated code" to copy the full updated text (including collapsed lines). When the browser blocks the clipboard it shows "Couldn't copy automatically — please select the updated code manually".
6. After switching views or expanding a gap, press Run again in the studio. The demo picks the default view for the current viewport width, enables collapsing and clears the active change block.

### Edge checks

- Identical texts: status reads "No differences", Next/Previous are disabled, and all lines stay visible.
- Empty text: both empty shows an empty-state message; an empty `before` produces an all-added diff, and an empty `after` produces an all-deleted diff.
- Mixed line endings: `\r\n`, `\r` and `\n` all split lines and render consistently; a single trailing newline does not add an extra empty line.
- Start with two identical 2,000-line texts. Changing only one line in the middle should show one addition and one deletion. Changing only the first and last lines should show the approximation notice and report 2,000 additions and 2,000 deletions.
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
| `mode` | Controlled view, either `'split'` or `'unified'`. Selecting a different view calls `onModeChange`. The view changes when the parent updates `mode`. |
| `defaultMode` | Initial uncontrolled view, either `'split'` or `'unified'`. An explicit value applies at every viewport width. The user can still switch views. |
| `onModeChange` | `(mode: CodeDiffMode) => void` when the user switches between split and unified views. |
| `collapseUnchanged` | Whether long unchanged runs collapse, default `true`. When `false`, every line is shown and no gap buttons appear. |
| `contextLines` | Unchanged lines kept around each change while collapsed, default 3, clamped to 0–20; non-finite values use 3. |
| `label` | Optional heading and region name, default "代码差异对比". Use distinct labels for multiple instances. |

When you omit both `mode` and `defaultMode`, the server and client both render Split first. After mounting, the component checks the viewport width once. At 640 CSS px or less it switches to Unified if the user has yet to switch views. Resizing the window later preserves the current view.

### Exact and approximate results

The component keeps consecutive matching lines at both ends. Let `n` and `m` be the numbers of remaining lines on each side. If one side is empty, all remaining lines are additions or deletions and the result is exact.

- For `0 < n × m ≤ 1,500,000`, the component finds a longest common subsequence (LCS) of the remaining lines. `MAX_LCS_CELLS` limits the number of line pairs compared when filling the table. Including the boundary row and column, the table has `(n + 1) × (m + 1)` cells.
- For `n × m > 1,500,000`, the status area marks the result as approximate. The middle counts as a deletion of all old lines followed by an insertion of all new lines, including any lines that still match within it. Copying still includes the entire updated text.

This limit applies only to filling the LCS table. Comparing very long lines or rendering many rows can still take time.

### Collapsing and resetting

Each change keeps up to `contextLines` unchanged lines on either side. Each remaining run of unchanged lines collapses into one expandable button. Collapsing preserves the change block counts and the text copied.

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
