import { useEffect, useMemo, useRef, useState } from 'react'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import type { Locale } from '../../i18n'
import { usePublicShare } from '../../share-head'
import { projectSummary } from '../../share-summary'
import { AgentCopy } from '../../ai-prompt'
import { SaveComponent } from '../../account'
import { Icon } from '../../space/controls'
import { FeedbackLink } from '../../space/feedback-link'
import { PreviewStage, useViewport } from '../preview-stage'
import { Related } from '../related'
import { byExample, exampleUrl, type Example } from './manifest'
import { projectHtml, showcaseCopy } from './source'
import './shell.css'

type Props = { id: string; locale: Locale }

function shortTitle(project: Example, locale: Locale) {
  return project.title[locale].split('·')[0].trim() || project.title[locale]
}

function TidePoster({ project, locale }: { project: Example; locale: Locale }) {
  const title = shortTitle(project, locale)
  return <div className="show-preview show-preview--tide" aria-hidden="true">
    <div className="show-tide-sky"><span /></div>
    <svg viewBox="0 0 360 225" preserveAspectRatio="none">
      <path d="M0 125c52-28 84 7 132-8 45-14 75-38 126-22 44 14 69 7 102-11v141H0Z" fill="#1c6975" opacity=".7" />
      <path d="M0 159c61-22 116 14 174-1 56-14 106-8 186 18v49H0Z" fill="#0a4a57" opacity=".88" />
      <path d="M-10 181c68-15 115 10 176 0 69-11 125-5 204 16" fill="none" stroke="#c9ece8" strokeOpacity=".7" strokeWidth="1.7" />
    </svg>
    <div className="show-tide-copy">
      <small>{project.category[locale]}</small>
      <strong>{title}</strong>
      <span>{project.title[locale].split('·')[1]?.trim() || 'TIDE'}</span>
    </div>
    <div className="show-tide-card"><span /><span /><span /></div>
  </div>
}

function FolioPoster({ project, locale }: { project: Example; locale: Locale }) {
  const title = shortTitle(project, locale)
  return <div className="show-preview show-preview--folio" aria-hidden="true">
    <div className="show-folio-copy">
      <small>{project.category[locale]}</small>
      <strong>{title}</strong>
      <span>FOLIO / 01—03</span>
    </div>
    <div className="show-folio-frame">
      <svg viewBox="0 0 128 160">
        <rect width="128" height="160" fill="#e9e3d6" />
        <rect width="128" height="50" fill="#163c73" />
        <circle cx="94" cy="38" r="14" fill="#f1a36b" />
        <path d="M0 102c29-20 51-8 72-27s33-9 56-4v89H0Z" fill="#2259a7" />
        <path d="M0 130c36-16 61-11 88-1s37 1 40-2v33H0Z" fill="#102d55" />
        <path d="M0 106c33-14 53-4 72-17s32-7 56-4" fill="none" stroke="#f5f0e4" strokeWidth="3" />
      </svg>
    </div>
    <div className="show-folio-dot" />
  </div>
}

function ArcPoster({ project, locale }: { project: Example; locale: Locale }) {
  const title = shortTitle(project, locale)
  return <div className="show-preview show-preview--arc" aria-hidden="true">
    <div className="show-arc-side"><i /><i /><i /></div>
    <div className="show-arc-main">
      <div className="show-arc-top"><small>{project.category[locale]}</small><strong>{title}</strong></div>
      <div className="show-arc-kpis"><span /><span /><span /></div>
      <svg className="show-arc-chart" viewBox="0 0 220 82" preserveAspectRatio="none">
        <path d="M2 64C24 56 33 39 53 46s24 13 43 1 23-30 42-26 24 17 38 5 22-25 40-22v77H2Z" fill="rgba(122,168,255,.16)" />
        <path d="M2 64C24 56 33 39 53 46s24 13 43 1 23-30 42-26 24 17 38 5 22-25 40-22" fill="none" stroke="#7aa8ff" strokeWidth="2" />
        <circle cx="176" cy="9" r="2.7" fill="#d7e6ff" />
      </svg>
    </div>
  </div>
}

export function ProjectPreview({ id, locale }: Props) {
  const project = byExample(id)
  if (!project) return null
  if (id === 'site-tide') return <TidePoster project={project} locale={locale} />
  if (id === 'site-atelier') return <FolioPoster project={project} locale={locale} />
  return <ArcPoster project={project} locale={locale} />
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fall through when clipboard permission is denied.
    }
  }
  const field = document.createElement('textarea')
  field.value = text
  field.setAttribute('readonly', '')
  field.style.position = 'fixed'
  field.style.opacity = '0'
  document.body.appendChild(field)
  field.select()
  const copied = document.execCommand('copy')
  field.remove()
  if (!copied) throw new Error('copy')
}

function ProjectViewport({ html, title, id, fit }: { html: string; title: string; id: string; fit: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  const [problem, setProblem] = useState(false)
  useViewport(frame, fit, 'site', true)
  useEffect(() => {
    setReady(false)
    setProblem(false)
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return
      if (event.data === 'swan:ready') setReady(true)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [html])
  return <div className="show-viewport ms-viewport" data-ready={ready || undefined}>
    <iframe
      key={id}
      ref={frame}
      className="ms-frame"
      title={title}
      srcDoc={html}
      sandbox="allow-scripts allow-downloads"
      referrerPolicy="no-referrer"
      onLoad={() => setReady(true)}
      onError={() => setProblem(true)}
    />
    {!ready && !problem && <div className="ms-status" role="status" aria-busy="true"><i /></div>}
    {problem && <div className="ms-status" role="status">{title}</div>}
  </div>
}

export function ProjectDetail({ id, locale }: Props) {
  const project = byExample(id)
  const copy = showcaseCopy[locale]
  const [view, setView] = useState<'preview' | 'source'>('preview')
  const [notice, setNotice] = useState('')
  const [manualLink, setManualLink] = useState(false)
  const linkButton = useRef<HTMLButtonElement>(null)
  const linkField = useRef<HTMLTextAreaElement>(null)
  const linkCopied = notice === copy.linkCopied
  const html = useMemo(() => projectHtml(id, locale), [id, locale])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 2400)
    return () => window.clearTimeout(timer)
  }, [notice])
  usePublicShare(project && html ? projectSummary(locale, project) : undefined)
  if (!project || !html) return null
  const title = project.title[locale]
  const options = [
    { value: 'preview' as const, label: copy.preview },
    { value: 'source' as const, label: copy.source },
  ]
  const url = exampleUrl(project.id, locale)
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setManualLink(false)
      setNotice(copy.linkCopied)
    } catch {
      setNotice('')
      // autoFocus handles the first mount. A retry reuses the same field.
      setManualLink(true)
      linkField.current?.focus()
      linkField.current?.select()
    }
  }
  async function copyHtml() {
    try {
      await copyText(html)
      setNotice(copy.copied)
    } catch {
      setNotice(copy.copyFailed)
    }
  }
  function downloadHtml() {
    try {
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = id + '-' + locale + '.html'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1200)
      setNotice(copy.downloaded)
    } catch {
      setNotice(copy.downloadFailed)
    }
  }
  return <>
    <header>
      <div className="sw-heading">
        <h1 dir="auto" className="font-display">{title}</h1>
        <div className="sw-actions">
          <AgentCopy locale={locale} id={id} title={title} />
          <div className="sw-actions">
            <GlassButton ref={linkButton} size="sm" className="show-copy-link px-2.5!" onClick={copyLink} aria-label={copy.copyLink}>
              <Icon name={linkCopied ? 'check' : 'pin'} size={15} />
              <span className="grid">
                <span aria-hidden className="invisible col-start-1 row-start-1">{copy.copyLink}</span>
                <span className="col-start-1 row-start-1">{linkCopied ? copy.linkCopied : copy.copyLink}</span>
              </span>
            </GlassButton>
            <FeedbackLink locale={locale} id={id} />
            <SaveComponent slug={id} locale={locale} recordVisit />
          </div>
        </div>
      </div>
      {manualLink && <label className="show-manual-link">
        {copy.manualLink}
        <textarea
          ref={linkField} className="show-link-url" dir="ltr" rows={2} value={url} readOnly autoFocus
          onFocus={event => event.currentTarget.select()}
          onClick={event => event.currentTarget.select()}
          onKeyDown={event => {
            if (event.key === 'Escape') {
              setManualLink(false)
              linkButton.current?.focus()
            }
          }}
        />
      </label>}
      <p className="sw-author">{[copy.original, project.category[locale], copy.license].join(' · ')}</p>
      <p className="sw-desc">{project.summary[locale]}</p>
    </header>
    <PreviewStage
      key={id + locale}
      locale={locale}
      preview={view === 'preview'}
      resize
      tabs={<GlassTabs size="sm" aria-label={copy.aboutTitle} value={view} onValueChange={setView} options={options} />}
    >
      {fit => view === 'preview' ? (
        <ProjectViewport key={id + locale} html={html} title={title} id={id} fit={fit} />
      ) : (
        <div className="ms-code show-source" dir="ltr">
          <div>
            <span className="show-source-file">{copy.files} · {(html.length / 1024).toFixed(1)} KB</span>
            <div className="show-source-actions">
              <GlassButton size="sm" onClick={() => { void copyHtml() }}>
                <svg aria-hidden="true" viewBox="0 0 20 20"><rect x="7" y="7" width="9" height="10" rx="2" /><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></svg>
                {copy.copy}
              </GlassButton>
              <GlassButton size="sm" onClick={downloadHtml}>
                <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M10 3v10m0 0 3.5-3.5M10 13 6.5 9.5M4 16.5h12" /></svg>
                {copy.download}
              </GlassButton>
            </div>
          </div>
          <pre tabIndex={0} dir="ltr"><code>{html}</code></pre>
        </div>
      )}
    </PreviewStage>
    <div className="show-meta">
      <span>{copy.demo}</span>
      <span>{copy.openNote}</span>
      <span className="show-notice" role="status" aria-live="polite">{notice}</span>
    </div>
    <Related key={id + locale} id={id} locale={locale} />
  </>
}
