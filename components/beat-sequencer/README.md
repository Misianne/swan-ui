[English](README.en.md)

# 网页节奏步进器 · BeatSequencer

在页面里直接编排一段四轨十六拍的循环节奏：底鼓、军鼓、踩镲和合成脉冲。点击或键盘切换拍点，调节速度后播放试听。所有音色都由浏览器原生 Web Audio 现场合成，不加载音频文件，也不请求外部接口。

## 试一下

在天鹅 UI 创作编辑器里**只导入 [src](src) 文件夹**，入口选 [index.tsx](src/index.tsx)。也可按[本地开发指南](../../docs/develop.md)安装锁定依赖，在仓库根目录运行 `node tools/community.mjs preview beat-sequencer`，打开 `build/beat-sequencer.html`。

1. 初始为「四拍律动」预设和暂停状态。点「播放」，播放头逐列移动并循环，底鼓、军鼓、踩镲和合成脉冲按已开启的拍点发声。
2. 点「碎拍」「切分」切换预设；点「清空」得到全空网格，播放时只移动播放头、不发声。再点拍点可随时切换开/关，播放中也可以编辑。
3. 拖动速度滑块或聚焦后按方向键，在 40–240 BPM 之间调节并立即影响步进速度。
4. 点「静音」只停止发声、保留视觉播放头；静音状态下点播放不会初始化 Web Audio。取消静音后重新按播放即可恢复声音。
5. 切换浅色与深色系统主题、开启「减少动态效果」，或模拟不支持 AudioContext 的环境，界面仍可编排和播放。
6. 在工作台点「重新运行」，回到初始预设、120 BPM 与暂停状态。

### 键盘复查

1. Tab 进入网格后，焦点落在第一颗拍点上；已显示焦点环。
2. 方向键在拍点间移动，到头后循环到另一侧；Home 和 End 跳到当前行首尾拍点，Ctrl/⌘ + Home/End 跳到首尾音轨的首尾拍点。
3. 空格或回车切换当前拍点；连续按 10 次应回到原状态，不多触发回调。
4. 焦点在网格或组件其他位置时按 P 切换播放和暂停。长按 P、空格或回车只切换一次。输入控件保留自己的按键行为。
5. 在 320px 宽的工作台预览中按 End，再连续按左箭头返回第一格。焦点环应始终留在固定行名右侧，页面宽度保持不变。使用指针选择另一格后按 Tab 离开，再按 Shift+Tab 回来，焦点应回到该格。

## 在页面中使用

保留 [src](src) 里三个文件的相对路径。只依赖 React，入口会引入 [style.css](src/style.css)。组件和演示不请求外部资源。

```tsx
import { useState } from 'react'
import { BeatSequencer, type BeatPattern } from './src'

export function Groove() {
  const [pattern, setPattern] = useState<BeatPattern>(
    Array.from({ length: 4 }, (_, r) =>
      Array.from({ length: 16 }, (_, s) => r === 0 && s % 4 === 0)))
  return (
    <BeatSequencer
      pattern={pattern}
      onPatternChange={setPattern}
      bpm={110}
      label="鼓机草稿"
    />
  )
}
```

具名导出 `BeatSequencer`、`BeatSequencerProps`、`BeatPattern`、`BeatTrack`、`BeatVoice`、`BEAT_STEPS`、`MIN_BPM`、`MAX_BPM`；默认导出无参 `Demo`，管理预设、清空和本地状态。

| 属性 | 类型和约定 |
| --- | --- |
| `pattern` | 可选 `boolean[][]` 二维网格，行对应 `tracks`，列固定 16 步。传入时为受控；缺行或越界列按未开启补齐，不修改传入数组。 |
| `defaultPattern` | 可选，非受控初始网格。默认全空。 |
| `tracks` | 可选 `BeatTrack[]`，每项含 `id`、`name`、`voice`（`kick` / `snare` / `hat` / `pulse`）、可选 `pitch`（脉冲音高 40–4000 Hz，越界钳制）和可选 `color`（CSS 颜色）。省略或空数组时使用内置四轨。 |
| `bpm` / `defaultBpm` | 速度，默认 120，合法范围 40–240，非有限值按 120、越界取最近边界。 |
| `playing` / `defaultPlaying` | 播放状态；默认暂停。受控时实际状态以 `playing` 为准。 |
| `muted` / `defaultMuted` | 静音状态，默认 `false`。静音只停声音，保留播放头；静音时点播放不创建 AudioContext。 |
| `disabled` | 可选，默认 `false`。禁用网格、播放、静音和速度调节；禁用后立即停止计时与发声。 |
| `label` | 可选标题与区域无障碍名称，默认「节奏步进器」。同页多实例应使用不同标题。 |
| `onPatternChange` | `(next: BeatPattern) => void`，每次切换拍点后发出新的完整网格。 |
| `onBpmChange` | `(bpm: number) => void`，仅当钳制后的速度变化时发出。 |
| `onPlayingChange` | `(playing: boolean) => void`，用户点播放/暂停或按 P 时发出。 |
| `onMutedChange` | `(muted: boolean) => void`，用户切换静音时发出。 |

Web Audio 只在用户主动播放且未静音时初始化。没有 `AudioContext` 或初始化失败时保留视觉步进。暂停、禁用或卸载会清理定时器并关闭上下文。静音也会关闭上下文，保留视觉步进。变速时复用已有上下文，停止旧节点并重置定时器。两个实例的状态独立。

## 操作与复查

- 网格语义为 `grid`，每行一个音轨，拍点是带 `aria-pressed` 的按钮，行列标题与每颗拍点均有可读名称；播放状态用 `role="status"` 提示，不逐拍打断读屏。
- 触屏下每颗拍点与独立按钮至少 44 × 44 CSS px；窄屏时网格在组件内部横向滚动，左侧音轨名吸住，列号保持可见，页面本身不出现横向滚动。
- 样式全部限定在 `.swan-beat-sequencer` 下，支持浅色/深色系统主题；焦点环 2 px 完整可见；减少动态效果时关闭过渡和缩放。
- 空网格、空音轨、极值 BPM、禁用态、静音与无音频环境均可用；禁用的拍点不触发回调。

在仓库根目录运行：

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview beat-sequencer
```

按 320 / 378 / 390 / 768 / 1440 CSS px 及 200% 缩放检查浅色与深色模式，再在工作台导入 `src/` 并点「重新运行」确认初始状态。

## 来源和许可

lmy-0311 原创组件、界面与合成音色逻辑，采用 MIT 许可。不包含第三方音频、图片或字体。
