import { exampleId, type ExampleId } from './community-preview'
import signIn from '../../community/LiquidGlassSignIn.tsx?raw'
import pricing from '../../community/GlassArcPricing.tsx?raw'
import checklist from '../../community/QuickstartChecklist.tsx?raw'
import rawOrbitStudy from '../../community/OrbitStudy.tsx?raw'
import rawSignalGrid from '../../community/SignalGrid.tsx?raw'
import rawTravelPass from '../../community/TravelPass.tsx?raw'
import rawSpringDrag from '../../community/SpringDrag.tsx?raw'
import rawBudgetRange from '../../community/BudgetRange.tsx?raw'
import rawQuickSwitch from '../../community/QuickSwitch.tsx?raw'

// Only detail pages offer raw TSX. Keep the source out of the collection
// and workspace bundles while checking the keys against the live examples.
const sources: Record<ExampleId, string> = {
  'orbit-study': rawOrbitStudy,
  'signal-data-grid': rawSignalGrid,
  'tilt-pass': rawTravelPass,
  'spring-drag': rawSpringDrag,
  'budget-range-slider': rawBudgetRange,
  'quick-command': rawQuickSwitch,
  'glass-sign-in': signIn,
  'tier-pricing': pricing,
  'quickstart-checklist': checklist,
}

export function communityCode(slug: string) {
  return sources[exampleId(slug)]
}
