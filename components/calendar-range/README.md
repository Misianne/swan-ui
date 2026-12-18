[天鹅 UI](../../README.md)　/　**简体中文**

# Calendar Range · 日期区间日历

在二维月历网格中选择起止日期区间，支持悬停与键盘聚焦区间预览、跨越禁用日与天数跨度校验、跨月/跨年翻页以及完整的漫游键盘导航。示例采用纯本地日期计算，0 外部网络请求。

## 运行示例

在天鹅 UI 创作编辑器中导入 `src` 文件夹，选择 [index.tsx](src/index.tsx) 为入口。默认导出的 `Demo` 无需参数，样式从同目录的 [style.css](src/style.css) 引入。

也可以在仓库根目录运行以下命令生成本地预览：

```sh
node tools/community.mjs preview calendar-range
```

打开生成的 `build/calendar-range.html` 即可试用，或将 `build/calendar-range.swan.json` 导入工作台。

## 接入自己的日期区间

从 `index.tsx` 具名导入 `CalendarRange` 和类型 `CalendarRangeProps`、`DateRangeValue`。组件同时支持受控（`value` + `onChange`）与非受控（`defaultValue`）模式。

| 属性 | 说明 |
| --- | --- |
| `value` | 受控区间 `{ start: string \| null; end: string \| null }`，日期格式 `YYYY-MM-DD` |
| `defaultValue` | 非受控初始区间 |
| `onChange(value)` | 区间变化时触发（包含仅选定起点和完整区间两种状态） |
| `month` / `defaultMonth` | 受控或初始展示月份，格式 `YYYY-MM` |
| `onMonthChange(month)` | 翻月或跨月键盘移动时触发 |
| `minDate` / `maxDate` | 可选日期上下限（`YYYY-MM-DD`） |
| `disabledDates` | 不可选日期数组（`YYYY-MM-DD[]`） |
| `minDays` / `maxDays` | 允许选择的最小/最大天数（含起止当天） |
| `weekStartsOn` | 每周起始日，`1` 为周一（默认），`0` 为周日 |
| `disabled` | 是否禁用整个日历交互，默认 `false` |
| `label` | 日历区域的无障碍标题，默认 `'日期区间日历'` |

## 操作与检查

- **点选与悬停预览**：先选开始日期，再移动鼠标或键盘聚焦目标日期时实时高亮待选区间；若跨越禁用日或超出天数限制会给出明确提示并拦截提交，保留当前起点方便重选。
- **键盘导航**：在日期网格中使用 `ArrowLeft/Right`（±1 天）、`ArrowUp/Down`（±7 天）、`Home/End`（行首/行尾）、`PageUp/PageDown`（上/下个月，`Shift` 跨年），`Enter`/`Space` 选定日期，待选终点时按 `Escape` 可清空重来。
- **触控与多屏适配**：所有日期格、翻月按钮、清空按钮与演示控制台按钮均保证不小于 `44 × 44` CSS px；`390px` 起七列直排不滚动，`320px` 窄屏网格内横向自适应不撑破页面；支持浅色/深色模式、减少动态效果与强制高对比度。

查看[组件设计与验收](../../docs/design.md) · [组件清单](component.json) · [MIT 许可](../LICENSE)
