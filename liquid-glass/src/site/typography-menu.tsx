import { useId, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import {
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass/glass-button-group'
import { LOCALES, type Locale } from './i18n'
import { FONT_FAMILIES, FONT_SIZES, useFontFamily, useFontSize, type FontFamily } from './typography'
import { UI } from './ui'

const FONT_PREVIEW: Record<FontFamily, string | undefined> = {
  default: undefined,
  system: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  serif: "ui-serif, Georgia, Cambria, 'Times New Roman', serif",
  mono: "'Geist Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
}

export function GlobeIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
      <circle cx="12" cy="12" r="9.6" />
      <ellipse cx="12" cy="12" rx="4.4" ry="9.6" />
      <path d="M2.4 12h19.2" />
    </svg>
  )
}

export function TypographyIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 18 8.25 6 13 18" />
      <path d="M5.1 14.2h6.3" />
      <path d="M15.4 12.2c.6-.8 1.5-1.2 2.5-1.2 1.6 0 2.6.9 2.6 2.5V18" />
      <path d="M20.5 14.8h-2.4c-1.5 0-2.6.7-2.6 1.7 0 1 .9 1.6 2.1 1.6 1.2 0 2.3-.6 2.9-1.6" />
    </svg>
  )
}

export function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="m3 10 5 5 9-10" />
    </svg>
  )
}

// A visually hidden toolbar item would still be a keyboard stop in the SDK.
function breakpoint(width: number) {
  const media = typeof window === 'undefined' ? null : window.matchMedia(`(max-width:${width}px)`)
  const subscribe = (update: () => void) => {
    media?.addEventListener('change', update)
    return () => media?.removeEventListener('change', update)
  }
  const matches = () => media?.matches ?? false
  return () => useSyncExternalStore(subscribe, matches, () => false)
}

export const useCompactWorkspace = breakpoint(590)
export const useCompactTheme = breakpoint(336)
const useCompactText = breakpoint(440)

// Both triggers share the surrounding group's single popup anchor.
export function PreferenceTriggers({ locale, workspace = false }: { locale: Locale; workspace?: boolean }) {
  const { lang, typography } = UI[locale]
  const id = useId()
  const compact = useCompactText()
  const button = workspace ? 'ws-glass-icon ws-compact-hide' : 'w-8 px-0! [&_svg]:size-4!'
  return (
    <>
      <GlassDropdownMenuTrigger asChild id={`${id}-lang`} payload="language">
        <GlassButtonGroupItem aria-label={lang.label} title={workspace ? undefined : lang.label}
          data-swan-hint={workspace ? lang.label : undefined} className={button}>
          <GlobeIcon />
        </GlassButtonGroupItem>
      </GlassDropdownMenuTrigger>
      {(workspace || !compact) && <>
        <GlassButtonGroupSeparator className={workspace ? 'ws-compact-hide' : 'max-[440px]:hidden!'} />
        <GlassDropdownMenuTrigger asChild id={`${id}-type`} payload="type">
          <GlassButtonGroupItem aria-label={typography.label} title={workspace ? undefined : typography.label}
            data-swan-hint={workspace ? typography.label : undefined}
            className={workspace ? button : button + ' max-[440px]:hidden!'}>
            <TypographyIcon />
          </GlassButtonGroupItem>
        </GlassDropdownMenuTrigger>
        {workspace && <GlassButtonGroupSeparator className="ws-compact-hide" />}
      </>}
    </>
  )
}

export function PreferenceContent({ locale, typography, onLanguage }: {
  locale: Locale; typography: boolean; onLanguage: (locale: Locale) => void
}) {
  const lang = UI[locale].lang
  const [font, setFont] = useFontFamily()
  const [size, setSize] = useFontSize()
  const t = UI[locale].typography
  if (!typography) return (
    <GlassDropdownMenuContent align="end" className="min-w-40! preference-menu">
      {LOCALES.map(l => (
        <GlassDropdownMenuItem key={l} aria-current={l === locale} onSelect={() => onLanguage(l)} className="justify-between text-body-sm">
          <span lang={l}>{lang[l]}</span>
          {l === locale && <CheckIcon />}
        </GlassDropdownMenuItem>
      ))}
    </GlassDropdownMenuContent>
  )
  return (
    <GlassDropdownMenuContent align="end" className="min-w-44! preference-menu">
      <div className="px-3.5 pt-1.5 pb-1 text-caption font-medium text-current/55 select-none">{t.font}</div>
      {FONT_FAMILIES.map((item) => (
        <GlassDropdownMenuItem key={item} aria-current={item === font} onSelect={() => setFont(item)} className="justify-between text-body-sm">
          <span style={FONT_PREVIEW[item] ? { fontFamily: FONT_PREVIEW[item] } : undefined}>{t.fonts[item]}</span>
          {item === font && <CheckIcon />}
        </GlassDropdownMenuItem>
      ))}
      <GlassDropdownMenuSeparator />
      <div className="px-3.5 pt-1.5 pb-1 text-caption font-medium text-current/55 select-none">{t.size}</div>
      {FONT_SIZES.map((item) => (
        <GlassDropdownMenuItem key={item} aria-current={item === size} onSelect={() => setSize(item)} className="justify-between text-body-sm">
          <span>{t.sizes[item]}</span>
          {item === size && <CheckIcon />}
        </GlassDropdownMenuItem>
      ))}
    </GlassDropdownMenuContent>
  )
}

// One option of a preference group. It is a plain button, not a GlassButton or a segmented
// lens: the sheet may hold ten of them on a phone, and a lens per group would mount a canvas
// for a state change that is one flat fill. The states are the desktop dropdown's, so the
// three surfaces agree: the selection is a check plus a current-colour wash, the focus a ring
// in the kit's blue, the press a deeper wash (no transform: reduced motion changes nothing).
const optionRow =
  'flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-2xl px-3.5 py-1.5 text-left text-ui font-medium [overflow-wrap:anywhere] transition-colors duration-150 outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] active:bg-current/15 [&_svg]:size-4 [&_svg]:shrink-0'

function OptionGroup<T extends string>({ label, value, options, onValueChange, className }: {
  label: string
  value: T
  options: readonly { value: T; label: ReactNode }[]
  onValueChange: (next: T) => void
  className: string
}) {
  const buttons = useRef(new Map<T, HTMLButtonElement | null>())
  // The arrow keys travel the group and select as they go, as a radiogroup does; the whole
  // group is one tab stop, on the selected option (the first one if nothing matches).
  const at = Math.max(options.findIndex((option) => option.value === value), 0)
  const move = (event: KeyboardEvent<HTMLButtonElement>, to: number) => {
    if (options.length === 0) return
    event.preventDefault()
    const next = options[(to + options.length) % options.length]
    onValueChange(next.value)
    buttons.current.get(next.value)?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map((option, index) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            ref={(node) => { buttons.current.set(option.value, node) }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={index === at ? 0 : -1}
            onClick={() => onValueChange(option.value)}
            onKeyDown={(event) => {
              if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
                  event.nativeEvent.isComposing) return
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') move(event, index + 1)
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') move(event, index - 1)
              else if (event.key === 'Home') move(event, 0)
              else if (event.key === 'End') move(event, options.length - 1)
            }}
            className={`${optionRow} ${selected ? 'bg-current/10' : 'hover:bg-current/5'}`}
          >
            <span className="min-w-0 flex-1">{option.label}</span>
            {selected && <CheckIcon />}
          </button>
        )
      })}
    </div>
  )
}

export function TypographyPanel({ locale }: { locale: Locale }) {
  const [font, setFont] = useFontFamily()
  const [size, setSize] = useFontSize()
  const t = UI[locale].typography
  const fonts = FONT_FAMILIES.map((item) => ({
    value: item,
    label: <span style={FONT_PREVIEW[item] ? { fontFamily: FONT_PREVIEW[item] } : undefined}>{t.fonts[item]}</span>,
  }))
  const sizes = FONT_SIZES.map((item) => ({ value: item, label: t.sizes[item] }))
  return (
    <div className="flex flex-col gap-4 border-t border-rail pt-5">
      <div className="flex flex-col gap-2">
        <p className="px-3 text-caption font-medium text-muted-foreground">{t.font}</p>
        <OptionGroup label={t.font} value={font} options={fonts} onValueChange={setFont}
          className="grid grid-cols-2 gap-1 px-2 max-[340px]:grid-cols-1" />
      </div>
      <div className="flex flex-col gap-2">
        <p className="px-3 text-caption font-medium text-muted-foreground">{t.size}</p>
        <OptionGroup label={t.size} value={size} options={sizes} onValueChange={setSize}
          className="grid grid-cols-3 gap-1 px-2 max-[400px]:grid-cols-1" />
      </div>
    </div>
  )
}
