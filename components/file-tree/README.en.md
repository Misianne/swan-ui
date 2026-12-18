[Swan UI](../../README.en.md)　/　[简体中文](README.md) · **English**

# File Tree

Browse project folders in an editor sidebar or a project guide. Search opens matching paths. Select a file to preview its summary and code. Misianne created this component under the [MIT license](../LICENSE). It requires only React. The demo uses local sample data and makes no file system or network requests.

## Run the demo

Import only the `src/` folder in Swan Studio and choose [index.tsx](src/index.tsx) as the entry. Its default export, `Demo`, takes no props and loads [style.css](src/style.css).

For a local preview, run this command from the repository root.

```sh
node tools/community.mjs preview file-tree
```

Open `build/file-tree.html` or import `build/file-tree.swan.json` into Swan Studio.

## Use your own tree

Keep the three files in `src/` together. Place this example alongside that folder. The entry exports `FileTree`, `FileTreeProps`, and `FileNode`. Give each node a stable ID unique across the tree.

```tsx
import { FileTree, type FileNode } from './src/index'

const nodes: FileNode[] = [{
  id: 'src', name: 'src', kind: 'folder',
  children: [{
    id: 'state', name: 'calendar-range-state-manager.tsx',
    kind: 'file', language: 'TypeScript', snippet: 'export const days = 7',
  }],
}]

export default function ProjectFiles() {
  return <FileTree nodes={nodes} defaultExpandedIds={['src']} />
}
```

If you supply `selectedId`, `expandedIds`, or `query`, update each supplied value in its callback. The component manages omitted values.

When an external update collapses the focused row’s branch, focus moves to the nearest visible ancestor. The selected file and preview path stay intact. If the user has moved to the search field or a control outside the tree, focus stays there.

| Prop | Behavior |
| --- | --- |
| `nodes` | Required `readonly FileNode[]`. Each node has `id`, `name`, and `kind` (`file` or `folder`). Optional fields include `children`, `size`, `language`, `summary`, and `snippet`. |
| `selectedId` / `defaultSelectedId` | Controlled or initial selection. Defaults to `null`. |
| `onSelect(id, node)` | Click, Enter, or Space selects the original node, including all its children even during filtering. |
| `expandedIds` / `defaultExpandedIds` | Controlled or initial array of expanded folder IDs. Defaults to `[]`. |
| `onExpandedChange(ids)` | Receives the updated folder IDs on expansion or collapse. |
| `query` / `onQueryChange(query)` | Search starts empty. Typing or clearing the field sends the new text. |
| `showSearch` / `showPreview` | Show the search field and preview panel. Both default to `true`. |
| `disabled` | Disables interaction. Defaults to `false`. |
| `label` | Accessible tree name. Defaults to `交互式文件树`. |

## Verify locally

1. Place the example in a 320px container. Tab into the tree and press End. Scroll the tree all the way right to read the filename suffix. Press Home to reveal the first row’s disclosure arrow and `src`. Press Down to see the beginning of the filename. The page should keep its width.
2. In the default demo, search for `tokens`. Focus `docs` and press Left to collapse it. Press Right twice to open it and enter the first child. Press Enter. The preview should keep `docs / theme-tokens.json` even after you choose “全部折叠” (Collapse all). Choose “清空” (Clear) to return focus to search.
3. Use Up and Down to move, Space to select, and `*` to expand sibling folders. The empty `assets` folder has no disclosure arrow and does not count as expanded. Choose “禁用文件树” (Disable tree) and check that search, selection, and expansion stop responding.
4. Try light and dark themes and reduced motion. At content widths up to 600px the preview stacks below the tree. Rows and toolbar buttons have touch targets of at least 44 × 44 CSS pixels.

[Design and verification](../../docs/design.en.md) · [Manifest](component.json) · [MIT license](../LICENSE)
