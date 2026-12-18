[Swan UI](../../README.en.md) / [简体中文](README.md) · **English**

# Calendar Range

Pick a departure date, then a return date. Moving the pointer or keyboard focus previews the range and its inclusive day count. An invalid second choice leaves the first date in place.

**Misianne** contributed the component under the [MIT license](../LICENSE). It uses React, the included CSS, and local sample data. The interface is in Simplified Chinese. It makes no external requests.

## Run the demo

Import only the `src` folder into Swan Studio. Select [index.tsx](src/index.tsx) as the entry. The default `Demo` export takes no props. To generate a standalone preview, run the following from the repository root.

```sh
node tools/community.mjs preview calendar-range
```

Open `build/calendar-range.html` or import `build/calendar-range.swan.json` into the workspace.

## Use the component

```tsx
import { useState } from 'react'
import { CalendarRange, type DateRangeValue } from './src/index'

export function Trip() {
  const [value, setValue] = useState<DateRangeValue>({ start: null, end: null })
  return <CalendarRange value={value} onChange={setValue} defaultMonth="2026-12"
    disabledDates={['2026-12-15']} minDays={2} maxDays={14} />
}
```

The entry also exports the `CalendarRangeProps` type. Use `YYYY-MM-DD` date strings and `YYYY-MM` months from January 1900 through December 2100. UTC calendar arithmetic keeps day counts stable through daylight saving changes. Initial rendering does not use the device clock.

| Prop | Behavior |
| --- | --- |
| `value` / `defaultValue` | Controlled range or initial uncontrolled range. Each field in `{ start, end }` is a date string or `null`. Both default to `null`. |
| `onChange(value)` | Receives the first date, a completed range in chronological order, or an empty range after clearing. Previews and rejected selections do not emit changes. |
| `month` / `defaultMonth` | Controlled or initial month. The fallback is the start month, then the month of `minDate`, then `2026-12`. |
| `onMonthChange(month)` | Requests a month when paging or moving focus across months. In controlled mode the parent accepts the request by updating `month`. |
| `minDate` / `maxDate` | Optional inclusive limits. |
| `disabledDates` | Optional array of dates that cannot be selected or crossed. |
| `minDays` / `maxDays` | Optional positive integer limits counting both endpoints. With `maxDays={1}`, one click completes the range. |
| `weekStartsOn` | Monday (`1`, default) or Sunday (`0`). |
| `disabled` | Disables interaction. Defaults to `false`. |
| `label` | Accessible calendar title. Defaults to `日期区间日历`. |

## Verify the behavior

1. The demo uses **7 January 2027** as its reference day. “近 7 天” selects 1–7 January. “近 14 天” selects 25 December through 7 January. Enabling the 2–10 day rule disables the 14-day preset and reports any existing conflict while preserving the supplied value.
2. Reload, then select 12 and 16 December. The blocked 15th prevents completion. Choose “周末短途” and check that the warning is replaced by 19–20 December, two days. Clearing the controlled value also removes the warning without another callback.
3. Click 16 December and leave the pointer still. Press Right to preview the 16th through the 17th. Move the pointer from the 23rd to the blocked 24th, or tab out of the grid, to clear the preview.
4. Arrow keys move one day or one week. Home and End move to row boundaries. Page Up and Page Down move by month, or by year with Shift. Enter and Space select a date. Escape clears an unfinished range.
5. Set `weekStartsOn={0}` and try `1900-01` and `2100-12`. Outward navigation and out-of-bounds cells are disabled. Keyboard navigation at the endpoints must not emit an invalid date or month.
6. Check the cross-year endpoints and inset focus ring in light and dark themes. Controls are at least 44 × 44 CSS pixels. Seven columns fit the 390-pixel demo. At 320 pixels the grid scrolls horizontally inside the panel. Reduced motion and forced colors are supported.

[Design and acceptance](../../docs/design.en.md) · [Manifest](component.json) · [MIT](../LICENSE)
