import type { Locale } from '../i18n'
import LiquidGlassSignIn from '../../community/LiquidGlassSignIn'
import GlassArcPricing from '../../community/GlassArcPricing'
import QuickstartChecklist from '../../community/QuickstartChecklist'
import OrbitStudy from '../../community/OrbitStudy'
import SignalGrid from '../../community/SignalGrid'
import TravelPass from '../../community/TravelPass'
import SpringDrag from '../../community/SpringDrag'
import BudgetRange from '../../community/BudgetRange'
import QuickSwitch from '../../community/QuickSwitch'
import './community.css'

const examples = {
  'orbit-study': OrbitStudy,
  'signal-data-grid': SignalGrid,
  'tilt-pass': TravelPass,
  'spring-drag': SpringDrag,
  'budget-range-slider': BudgetRange,
  'quick-command': QuickSwitch,
  'glass-sign-in': LiquidGlassSignIn,
  'tier-pricing': GlassArcPricing,
  'quickstart-checklist': QuickstartChecklist,
}

export type ExampleId = keyof typeof examples
export function exampleId(slug: string): ExampleId {
  if (!Object.hasOwn(examples, slug)) throw new Error('Unknown example: ' + slug)
  return slug as ExampleId
}

export function CommunityPreview({ slug, locale, compact }: { slug: string; locale: Locale; compact?: boolean }) {
  const Component = examples[exampleId(slug)]
  return (
    <div className="swan-community" data-compact={compact || undefined} data-example={slug} inert={compact}>
      <div className="swan-community-canvas">
        <Component locale={locale} />
      </div>
    </div>
  )
}
