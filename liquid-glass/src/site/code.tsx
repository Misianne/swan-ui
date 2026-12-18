import { HugeiconsIcon } from '@hugeicons/react'
import { measure } from './activity'
import { Cancel01Icon, CheckIcon, CopyIcon } from '@hugeicons/core-free-icons'
import { createPageCopy, type PageCopyStatus } from './copy-page'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { GlassButton } from '@/components/liquid-glass'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

import { PACKAGE_MANAGERS, PM_KEY, installCommand, type Locale, type PackageManager } from './i18n'
import { UI } from './ui'

// One pass over the source: comments, strings, JSX tag names, attributes, keywords.
const TSX = new RegExp(
  [
    String.raw`(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)`,
    String.raw`(?<string>'[^'\n]*'|"[^"\n]*"|\`[^\`]*\`)`,
    String.raw`(?<=<\/?)(?<tag>[A-Za-z][\w.]*)`,
    String.raw`(?<attr>\b[a-zA-Z][\w-]*)(?==[{"'])`,
    String.raw`\b(?<keyword>import|from|export|const|let|function|return|type|default|true|false|null|undefined|new)\b`,
  ].join('|'),
  'g',
)
const BASH = /(?<comment>#[^\n]*)|(?<string>'[^'\n]*'|"[^"\n]*")|^(?<keyword>[\w-]+)/gm

export type CodeLang = 'tsx' | 'bash' | 'text'

export const langOf = (title?: string): CodeLang => (title === 'terminal' ? 'bash' : title === 'prompt' ? 'text' : 'tsx')

export function highlight(code: string, lang: CodeLang): ReactNode[] {
  if (lang === 'text') return [code]
  const out: ReactNode[] = []
  let last = 0
  for (const m of code.matchAll(lang === 'bash' ? BASH : TSX)) {
    const kind = Object.entries(m.groups ?? {}).find(([, v]) => v !== undefined)?.[0]
    if (!kind || m.index === undefined) continue
    if (m.index > last) out.push(code.slice(last, m.index))
    out.push(
      <span key={m.index} className={`tok-${kind}`}>
        {m[0]}
      </span>,
    )
    last = m.index + m[0].length
  }
  out.push(code.slice(last))
  return out
}

/** Keep the visible result and the announcement tied to the latest click. */
export function CopyButton({ text, locale, className = '' }: { text: string; locale: Locale; className?: string }) {
  const [status, setStatus] = useState<PageCopyStatus>(null)
  const [copier] = useState(() => createPageCopy(next => {
    setStatus(next)
    if (next === 'copied') measure('copy')
  }))
  useEffect(() => {
    setStatus(null)
    return copier.dispose
  }, [copier, text])
  const t = UI[locale].code
  const failed = status === 'copyFailed'
  const done = status === 'copied'
  return (
    <>
      <GlassButton material="tinted" tempo="quick" size="sm" aria-label={t.copy}
        title={failed ? t.copyFailed : t.copy} data-state={failed ? 'failed' : done ? 'copied' : 'idle'}
        onClick={() => void copier.copy(text, navigator.clipboard)}
        className={cn("size-7! bg-surface px-0! text-muted-foreground hover:text-foreground", className)}>
        <span aria-hidden className="icon-swap">
          <HugeiconsIcon icon={CopyIcon} data-shown={!done && !failed} className="size-3.5" />
          <HugeiconsIcon icon={CheckIcon} data-shown={done} className="size-3.5" />
          <HugeiconsIcon icon={Cancel01Icon} data-shown={failed} className="size-3.5 text-destructive" />
        </span>
      </GlassButton>
      <span role="status" className="sr-only">
        {done ? t.copied : failed ? t.copyFailed : ''}
      </span>
    </>
  )
}

/** Highlighted source. `bare` drops the frame, for use inside another box. */
export function CodeBlock({
  code,
  title,
  locale,
  bare = false,
  className = '',
}: {
  code: string
  title?: string
  locale: Locale
  bare?: boolean
  className?: string
}) {
  return (
    <div className={cn('overflow-hidden bg-code', !bare && 'rounded-xl border border-border', className)}>
      {title && (
        <div className="flex h-10 items-center justify-between border-b border-border pr-1.5 pl-4">
          <span className="font-mono text-caption text-muted-foreground">{title}</span>
          <CopyButton text={code} locale={locale} />
        </div>
      )}
      <div className="relative">
        {!title && <CopyButton text={code} locale={locale} className="absolute top-2 right-2" />}
        <pre className="max-h-[520px] overflow-auto px-4 py-3.5 font-mono text-ui leading-[1.7] text-foreground">
          <code>{highlight(code, langOf(title))}</code>
        </pre>
      </div>
    </div>
  )
}

// ── Install command with package-manager tabs ──
// One choice for the whole site, remembered across visits (and shared by every instance).
// When storage is unavailable or read-only, keep the chosen package manager in memory so
// every command on the page still switches and stays in sync.

const DEFAULT_PM: PackageManager = 'npm'
const pmListeners = new Set<() => void>()
let memoryPm: PackageManager | null = null
let pmSyncTarget: Window | null = null

const isPackageManager = (value: string | null | undefined): value is PackageManager =>
  typeof value === 'string' && (PACKAGE_MANAGERS as readonly string[]).includes(value)

const readStorageState = (): { readable: boolean; value: PackageManager | null } => {
  try {
    const v = localStorage.getItem(PM_KEY)
    return { readable: true, value: isPackageManager(v) ? v : null }
  } catch {
    return { readable: false, value: null }
  }
}

const readStoredPm = (): PackageManager | null => readStorageState().value

const notifyPm = () => {
  pmListeners.forEach((l) => l())
}

const onPmStorage = (event: StorageEvent) => {
  try {
    if (event.storageArea && event.storageArea !== localStorage) return
  } catch {}
  if (event.key !== PM_KEY && event.key !== null) return
  const current = readStorageState()
  if (current.readable) {
    memoryPm = null
  } else if (event.key === PM_KEY && isPackageManager(event.newValue)) {
    memoryPm = event.newValue
  } else {
    memoryPm = null
  }
  notifyPm()
}

function ensurePmSync() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || pmSyncTarget === window) return
  pmSyncTarget = window
  window.addEventListener('storage', onPmStorage)
}

const readPm = (): PackageManager => memoryPm ?? readStoredPm() ?? DEFAULT_PM

function setPm(pm: PackageManager) {
  if (!isPackageManager(pm)) return
  let persisted = false
  try {
    localStorage.setItem(PM_KEY, pm)
    persisted = readStoredPm() === pm
  } catch {}
  memoryPm = persisted ? null : pm
  notifyPm()
}

function subscribePm(cb: () => void) {
  ensurePmSync()
  pmListeners.add(cb)
  return () => pmListeners.delete(cb)
}

function usePm() {
  return useSyncExternalStore(subscribePm, readPm, () => DEFAULT_PM)
}

/**
 * `npx shadcn add …` with pnpm / npm / yarn / bun tabs on a shared lens and a copy button. The
 * command wraps instead of scrolling out of sight, so the whole URL is always readable.
 */
export function InstallCommand({ item, locale, className = '' }: { item: string; locale: Locale; className?: string }) {
  const pm = usePm()
  return (
    <Tabs value={pm} onValueChange={(v) => setPm(v as PackageManager)} className={cn('min-w-0 overflow-hidden rounded-xl border border-border bg-code', className)}>
      <div className="flex h-10 items-center gap-1 border-b border-border pr-1.5 pl-2">
        <TabsList current={pm} aria-label={UI[locale].code.packageManager} className="[&_[role=tab]]:px-[7px] max-[390px]:[&_[role=tab]]:px-[5px]">
          {PACKAGE_MANAGERS.map((k) => (
            <TabsTrigger key={k} value={k} className="px-2 font-mono text-caption data-[state=active]:font-normal">
              {k}
            </TabsTrigger>
          ))}
        </TabsList>
        <CopyButton text={installCommand(item, pm)} locale={locale} className="ml-auto" />
      </div>
      {PACKAGE_MANAGERS.map((k) => (
        <TabsContent key={k} value={k} className="flex min-w-0 items-baseline gap-3 px-4 py-3">
          <span aria-hidden="true" className="font-mono text-ui text-muted-foreground select-none">
            $
          </span>
          <code className="min-w-0 flex-1 font-mono text-ui whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{installCommand(item, k)}</code>
        </TabsContent>
      ))}
    </Tabs>
  )
}
