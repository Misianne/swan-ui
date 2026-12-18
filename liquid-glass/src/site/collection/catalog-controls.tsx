import { useState, useSyncExternalStore } from 'react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { SwanSelect } from '@/site/controls/choice'
import type { Locale } from '../i18n'
import { labels } from './labels'
import { siteWords } from './site-words'

const compactFilters = typeof window === 'undefined' ? null : window.matchMedia('(max-width: 900px)')
const jumpOptics = { shadow: .62, shadowOffset: .7, shadowSoftness: 2 }

function watchFilters(onChange: () => void) {
  compactFilters?.addEventListener('change', onChange)
  return () => compactFilters?.removeEventListener('change', onChange)
}

// The static page includes both layouts so CSS can choose before hydration.
// After that only the visible controls need a lens, observers and SDK state.
export function useCompactFilters() {
  return useSyncExternalStore(watchFilters, () => compactFilters?.matches, () => undefined)
}

type Facets<T extends string> = {
  label: string
  value: T
  options: { value: T; label: string; count: number | string }[]
  onValueChange: (next: T) => void
}

export function FacetTabs<T extends string>({ label, value, options, onValueChange }: Facets<T>) {
  // A second press on the current filter clears it. The SDK only emits
  // changes for a different radio, including keyboard and drag selection.
  return <div className="sw-facet" onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('[role=radio][aria-checked=true]')) {
      event.preventDefault()
      onValueChange(value)
    }
  }}>
    <GlassTabs size="md" orientation="vertical" aria-label={label} value={value} onValueChange={onValueChange}
      options={options.map(option => ({
        value: option.value,
        label: <span data-value={option.value} className="sw-facet-label">
          <span>{option.label}</span>
          <span>{option.count}</span>
        </span>,
      }))} />
  </div>
}

type PageProps = { page: number; pages: number; label: string; go: (value: number) => void }

function PageJump({ page, pages, label, go }: PageProps) {
  const [draft, setDraft] = useState(String(page))
  function submit() {
    const value = Number(draft)
    setDraft(String(page))
    if (Number.isSafeInteger(value) && value > 0 && value !== page) go(Math.min(value, pages))
  }
  return <form className="sw-jump" onSubmit={event => { event.preventDefault(); submit() }}>
    <GlassInput name="page" size="sm" clearable={false} material="tinted" optics={jumpOptics} className="w-28 bg-surface text-foreground" inputClassName="text-center"
      aria-label={label} inputMode="numeric" enterKeyHint="go" autoComplete="off" maxLength={String(pages).length}
      value={draft} onValueChange={setDraft} end={'/ ' + pages} onFocus={event => event.target.select()}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.value = String(page)
          event.currentTarget.blur()
        }
      }}
      onBlur={event => {
        if (!event.relatedTarget && event.target.value !== String(page)) submit()
        else setDraft(String(page))
      }} />
  </form>
}

export function CatalogPager({ locale, page, pages, label, go }: PageProps & { locale: Locale }) {
  const t = labels(locale)
  const pageLabel = siteWords(locale).page
  return <nav className="sw-pages" aria-label={label}>
    <GlassButtonGroup size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={label}>
      <GlassButtonGroupItem disabled={page <= 1} onClick={() => go(page - 1)}>{t.previous}</GlassButtonGroupItem>
      <GlassButtonGroupSeparator />
      <GlassButtonGroupItem disabled={page >= pages} onClick={() => go(page + 1)}>{t.next}</GlassButtonGroupItem>
    </GlassButtonGroup>
    {pages > 20 ? <PageJump key={page} page={page} pages={pages} label={pageLabel} go={go} /> :
      <SwanSelect aria-label={pageLabel} value={page} onValueChange={value => go(Number(value))}>
        {Array.from({ length: pages }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} / {pages}</option>)}
      </SwanSelect>}
  </nav>
}
