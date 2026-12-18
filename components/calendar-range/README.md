[天鹅 UI](../../README.md)　/　**简体中文** · [English](README.en.md)

# Calendar Range · 日期区间日历

在月历中选择出发和返回日期。悬停或移动键盘焦点时，日历会预览区间并显示天数。遇到禁用日或天数不合规时，起点会保留，方便重选终点。

作者为 **Misianne**，采用 [MIT 许可](../LICENSE)。组件只依赖 React 和随附的 CSS，示例使用合成日期，不发起外部请求。界面文案为简体中文。

## 运行示例

在天鹅 UI 创作编辑器中导入 `src` 文件夹，选择 [index.tsx](src/index.tsx) 为入口。默认导出的 `Demo` 无需参数，样式从同目录的 [style.css](src/style.css) 引入。

也可以在仓库根目录生成本地预览。

```sh
node tools/community.mjs preview calendar-range
```

打开生成的 `build/calendar-range.html` 即可试用，或将 `build/calendar-range.swan.json` 导入工作台。

## 接入自己的日期区间

从 `index.tsx` 具名导入 `CalendarRange` 和类型 `CalendarRangeProps`、`DateRangeValue`。组件同时支持受控（`value` + `onChange`）与非受控（`defaultValue`）模式。

```tsx
import { useState } from 'react'
import { CalendarRange, type DateRangeValue } from './src/index'

export function Trip() {
  const [value, setValue] = useState<DateRangeValue>({ start: null, end: null })
  return <CalendarRange value={value} onChange={setValue} defaultMonth="2026-12"
    disabledDates={['2026-12-15']} minDays={2} maxDays={14} />
}
```

日期用 `YYYY-MM-DD`，月份用 `YYYY-MM`。支持范围为 1900 年 1 月 1 日至 2100 年 12 月 31 日。按 UTC 日历计算，不使用设备当前时间，服务端预渲染与不同时区的首屏一致。

| 属性 | 说明 |
| --- | --- |
| `value` | 受控区间 `{ start: string \| null; end: string \| null }`，日期格式 `YYYY-MM-DD` |
| `defaultValue` | 非受控初始区间，默认两端均为 `null` |
| `onChange(value)` | 选起点、完成区间或清空时回传 `DateRangeValue`。逆向选择自动排序，预览和无效选择不回传 |
| `month` / `defaultMonth` | 受控或初始月份。未指定时，依次取起点、最早可选日所在月份或 `2026-12` |
| `onMonthChange(month)` | 翻月或键盘跨月时请求新月份。受控模式由父组件决定是否接受 |
| `minDate` / `maxDate` | 可选日期上下限（`YYYY-MM-DD`） |
| `disabledDates` | 不可选日期数组（`YYYY-MM-DD[]`） |
| `minDays` / `maxDays` | 可选正整数天数，含起止当天，默认不限。`maxDays={1}` 时一次点选即完成 |
| `weekStartsOn` | 每周起始日，`1` 为周一（默认），`0` 为周日 |
| `disabled` | 是否禁用整个日历交互，默认 `false` |
| `label` | 日历区域的无障碍标题，默认 `'日期区间日历'` |

## 操作与检查

1. 示例以 **2027/01/07** 为固定参考日。点「近 7 天」应为 1 月 1 日至 7 日。点「近 14 天」应为 12 月 25 日至 1 月 7 日。启用 2–10 天限制后，14 天预设停用。已有超限区间会显示原因，由调用方决定是否替换。
2. 重开示例，依次选 12 月 12 日、16 日，应提示区间包含禁用的 15 日。点「周末短途」后应只显示 19–20 日、共 2 天，旧错误消失。父组件传入空区间也能清除错误，不额外触发回调。
3. 点 16 日，保持鼠标不动，按右箭头应聚焦 17 日并预览 2 天。鼠标从 23 日移至禁用的 24 日或按 Tab 离开网格，预览应消失。
4. 左右、上下箭头分别移动一天、一周。`Home` 和 `End` 移到行首和行尾。`PageUp` 和 `PageDown` 翻月，配合 `Shift` 跨年。用 `Enter` 或空格选择，等待终点时按 `Escape` 清空。
5. 分别传入 `month="1900-01"`、`month="2100-12"` 和 `weekStartsOn={0}`。最早月的上月按钮和最晚月的下月按钮禁用，越界日期不可选，继续向外移动不触发回调。
6. 在明暗模式下检查「跨月跨年」的端点、月外日期与键盘焦点。操作区域至少为 44 × 44 CSS 像素。390 像素宽的示例显示七列，320 像素宽时可在网格内横向滚动。支持减少动态效果与强制颜色。

查看[组件设计与验收](../../docs/design.md) · [组件清单](component.json) · [MIT 许可](../LICENSE)
