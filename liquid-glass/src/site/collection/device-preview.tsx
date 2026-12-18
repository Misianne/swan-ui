import { useEffect, useRef, useState } from 'react'
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass'
import type { Locale } from '../i18n'
import { labels } from './labels'

// Only the curated, bundled examples can run in this same-origin viewport.
// Imported works and third-party archives always use their sandboxed readers.
type Props = {
  locale: Locale
  kind: 'glass' | 'community'
  demo: string
  title: string
  onExit: (restoreFocus?: boolean) => void
}
const skeleton = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="swan-device-root"></main></body></html>'

export type FramePhase = 'loading' | 'ready' | 'error'
type FrameProps = Omit<Props, 'onExit'> & { card?: boolean; report: (phase: FramePhase) => void }

export function ExampleFrame({ locale, kind, demo, title, card = false, report }: FrameProps) {
  const [doc, setDoc] = useState<Document | null>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    const element = frame.current
    if (!doc || !element || element.contentDocument !== doc) return
    const host = doc.getElementById('swan-device-root')
    if (!host) return
    let ended = false
    const finish = (state: 'ready' | 'error') => {
      if (ended) return
      ended = true
      clearTimeout(timer)
      report(state)
    }
    const ready = () => finish('ready')
    const fail = () => finish('error')
    const timer = window.setTimeout(fail, 15000)
    element.addEventListener('swan-ready', ready)
    element.addEventListener('swan-error', fail)
    const root = doc.documentElement
    root.lang = locale
    doc.title = title
    host.dataset.kind = kind
    host.dataset.demo = demo
    if (card) {
      host.dataset.card = ''
      // Inertness on the outer poster does not cross frames. Portals
      // (including dialogs) must not steal focus from the catalog search.
      root.inert = true
    }
    const theme = () => {
      root.dataset.theme = document.documentElement.dataset.theme || 'light'
      root.style.colorScheme = root.dataset.theme
    }
    theme()
    const observer = new MutationObserver(theme)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

    async function mount(child: Document) {
      const offline = document.querySelector<HTMLScriptElement>('#swan-offline-app')
      const module = offline ? null : card ? await import('./card-entry') : await import('./device-entry')
      if (ended) return
      // Stylesheets are local, already fetched by the parent. Wait for them so
      // the glass engine measures the final layout on its first render.
      const styles = document.head.querySelectorAll('link[rel="stylesheet"], style')
      await Promise.all(Array.from(styles, (style) => new Promise<void>((resolve, reject) => {
        const copy = style.cloneNode(true) as HTMLElement
        if (style.tagName === 'LINK') {
          copy.onload = () => resolve()
          copy.onerror = reject
        } else resolve()
        child.head.appendChild(copy)
      })))
      if (ended) return
      const script = child.createElement('script')
      script.onerror = fail
      if (offline) script.textContent = offline.textContent
      else if (module) {
        script.type = 'module'
        if (import.meta.env.DEV) {
          // A srcdoc does not pass through Vite's HTML preamble transform.
          script.textContent = [
            'import { injectIntoGlobalHook } from "/@react-refresh"',
            'injectIntoGlobalHook(window)',
            'window.$RefreshReg$ = () => {}',
            'window.$RefreshSig$ = () => value => value',
            'await import(' + JSON.stringify(module.deviceEntry) + ')',
          ].join(';')
        } else script.src = module.deviceEntry
      }
      child.body.appendChild(script)
    }
    void mount(doc).catch(fail)
    return () => {
      ended = true
      observer.disconnect()
      clearTimeout(timer)
      element.removeEventListener('swan-ready', ready)
      element.removeEventListener('swan-error', fail)
    }
  }, [doc, demo, kind, locale, title, card, report])
  return <iframe data-swan-device={card ? undefined : ''} ref={frame} title={title} width="390" height="844"
    className={card ? 'sw-sample sw-preview-live' : undefined}
    data-swan-card={card ? '' : undefined} tabIndex={card ? -1 : undefined}
    srcDoc={skeleton} onLoad={event => setDoc(event.currentTarget.contentDocument)} />
}

export function DevicePreview({ locale, kind, demo, title, onExit }: Props) {
  const [phase, setPhase] = useState<FramePhase>('loading')
  const [attempt, setAttempt] = useState(0)
  const errorBox = useRef<HTMLDivElement>(null)
  const t = labels(locale)
  function exitToDesktop() {
    const active = typeof document !== 'undefined' ? document.activeElement : null
    const fromError = !active || active === document.body || !!errorBox.current?.contains(active)
    onExit(fromError)
  }
  return <div className="sw-device-area" data-phase={phase} aria-busy={phase === 'loading'}>
    <div className="sw-device">
      <ExampleFrame key={attempt} {...{ locale, kind, demo, title }} report={setPhase} />
      {phase === 'loading' && <span className="sw-device-loading" aria-hidden />}
      {phase === 'error' && <div ref={errorBox} role="alert" className="sw-device-error">
        <GlassButtonGroup orientation="vertical" size="sm" tempo="quick" className="bg-surface text-foreground" aria-label={t.phone}>
          <GlassButtonGroupItem onClick={() => { setPhase('loading'); setAttempt(n => n + 1) }}>{t.retryDevice}</GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem onClick={exitToDesktop}>{t.wide}</GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>}
    </div>
  </div>
}
