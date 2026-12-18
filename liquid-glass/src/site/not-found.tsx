import { Link } from '@tanstack/react-router'

import { GlassButton } from '@/components/liquid-glass'

import { localeParam, type Locale } from './i18n'
import { exactActive } from './links'
import { UI } from './ui'

export function NotFound({ locale }: { locale: Locale }) {
  const t = UI[locale].notFound
  return (
    <main data-not-found="" className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-32 text-center">
      <h1 className="font-display text-[28px] tracking-[-0.01em] text-foreground">{t.title}</h1>
      <p className="text-body text-muted-foreground">{t.body}</p>
      <GlassButton asChild material="tinted" tempo="quick" className="mt-3 bg-foreground text-background">
        <Link reloadDocument to="/{-$locale}" params={{ locale: localeParam(locale) }} activeOptions={exactActive}>
          {t.home}
        </Link>
      </GlassButton>
    </main>
  )
}
