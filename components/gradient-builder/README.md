[English](README.en.md)

# 多色标渐变生成器 · GradientBuilder

在画布上直观添加、删除和拖动 2–6 个渐变色标，切换线性或径向渐变并调节角度，实时预览大画布效果，最后一键复制对应的 CSS `background` 声明。适合设计系统调试、背景配色和前端样式创作。

## 试一下

在天鹅 UI 创作编辑器里**只导入 [src](src) 文件夹**，入口选 [index.tsx](src/index.tsx)。也可按[本地开发指南](../../docs/develop.md)安装锁定依赖，在仓库根目录运行 `node tools/community.mjs preview gradient-builder`，打开 `build/gradient-builder.html`。

1. 初始为「暮光」预设、线性 135°。点「极光」「晴空」「暖阳」切换预设，画布、轨道和 CSS 输出同步更新。
2. 拖动轨道上的色标手柄实时调整位置；手柄在 0% 与 100% 端点时仍完整可见，按住移动不会跳值，拖动中按 Esc 或触发 `pointercancel` 会恢复起始位置。
3. 聚焦色标手柄（`role="slider"`）：←/→ 每次移动 1%，Shift + ←/→ 移动 10%，Home/End 到 0%/100%，Delete/Backspace 删除（至少保留 2 个）。
4. 在列表中编辑色标颜色：原生取色器即时生效；十六进制输入框按回车或失焦提交，无效色值（如 `#12`）恢复原值并提示；Esc 放弃草稿。
5. 点「添加色标」在最大间距中点插入新色标（最多 6 个，达上限禁用）；点删除按钮移除色标（最少 2 个时禁用）。
6. 切换「线性 / 径向」与角度滑块（0–360°，径向时角度禁用并提示忽略角度）。
7. 点「复制 CSS」复制 `background: ...;`；剪贴板不可用时回退到选中代码并提示手动复制。
8. 在工作台点「重新运行」，回到初始预设。

### 拖动与边界复查

- 拖动起点、终点手柄时按住不动再移动，位置应从当前值连续变化，不应瞬间跳到指针位置。
- 触屏上双指操作时只跟踪第一个 `pointerId`，其余手指忽略；手柄 `touch-action: none`，画布和轨道区域保持 `touch-action: pan-y`，页面仍可纵向滚动。
- 320px 宽度下色标列表自动换行，代码区换行显示，页面无横向滚动；触屏按钮、手柄和输入框至少 44 × 44 CSS px。
- 三个色标位置重合时仍可聚焦或用列表编辑每一个；尝试删除到只剩两个后删除按钮变为禁用。

## 在页面中使用

保留 [src](src) 里三个文件的相对路径。只依赖 React，入口会引入 [style.css](src/style.css)。组件和演示不请求外部资源。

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
  return <GradientBuilder value={value} onChange={setValue} label="横幅背景" />
}
```

具名导出 `GradientBuilder`、`GradientBuilderProps`、`GradientValue`、`GradientStop`、`GradientType`、`MIN_STOPS`、`MAX_STOPS`；默认导出无参 `Demo`，管理预设和本地状态。

| 属性 | 类型和约定 |
| --- | --- |
| `value` / `defaultValue` | 渐变值：`type` 为 `linear` 或 `radial`；`angle` 为 0–360 度（越界或非有限值钳制/取整，缺省 0）；`stops` 为 2–6 个色标，每项 `{ color, position }`。传入 `value` 时为受控，显示以传入值为准；色值规范化成小写 `#rrggbb`，位置钳制到 0–100 并保留一位小数，非法色值回退 `#808080`，不足 2 个自动补齐、超出 6 个截断。 |
| `onChange` | `(value: GradientValue) => void`，颜色、位置、增删色标、类型或角度实际改变时发出新对象。 |
| `disabled` | 可选，默认 `false`。禁用全部编辑与复制按钮，画布和代码仍可读；禁用时结束进行中的拖动。 |
| `label` | 可选标题与区域无障碍名称，默认「多色标渐变生成器」。同页多实例请使用不同标题。 |

导出的渐变 CSS 省略多余小数：线形使用 `linear-gradient(${angle}deg, ...)`，径向使用 `radial-gradient(circle at 50% 50%, ...)`；色标按位置排序后输出。轨道背景固定为从左到右的水平渐变，便于编辑位置。点击色标手柄时使用指针按下时的位置加位移换算，不按指针绝对位置跳值；仅接受主鼠标键或首个触点，并通过 `setPointerCapture` 锁定单一 `pointerId`。复制采用可见代码选区与 `document.execCommand('copy')`，失败时选中并聚焦代码并提示手动复制。

## 操作与复查

- 样式全部限定在 `.swan-gradient-builder` 下；支持浅色/深色系统主题，焦点环 2 px 完整可见，包括 0%/100% 端点手柄；`prefers-reduced-motion: reduce` 下关闭过渡与缩放。
- 色标手柄为带 `aria-valuemin/max/now/valuetext` 的 `slider`；提示、无效色值和复制结果通过 `role="status"` 告知读屏。
- 所有触屏可点区域至少 44 × 44 CSS px；320px 宽度下不出现页面横向滚动；同页两个实例的状态、拖动与提示互不影响。
- 可达边界：最少 2 个色标、最多 6 个色标、角度 0/360、位置 0/100、空输入与非有限值、禁用态。

在仓库根目录运行：

```sh
node tools/community.mjs check
node tools/community.mjs compile
node tools/community.mjs preview gradient-builder
```

按 320 / 378 / 390 / 768 / 1440 CSS px 及 200% 缩放检查浅色与深色模式，再在工作台导入 `src/` 并点「重新运行」确认初始状态。

## 来源和许可

lmy-0311 原创组件、界面与颜色计算逻辑，采用 MIT 许可。不包含第三方图片、字体或外部接口。
