import { useSyncExternalStore } from 'react'

import { BAR } from './head-script'
import { LOCALES, THEME_KEY } from './i18n'

export type Theme = 'light' | 'dark'

const listeners = new Set<() => void>()
const read = (): Theme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')

/** The page theme, held on <html data-theme> (set before paint by the head script). */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    read,
    () => 'light' as Theme,
  )
  return [theme, setTheme]
}

// Liquid Glass UI's theme turn and both glimm palettes (glimm.dev/demos/theme, MIT).
// The home page uses the renderer's full reach and its default ripple and ramp.
const HOME_TURN = {
  look: 'band' as const,
  gather: 620,
  hold: 1,
  strike: 1,
  snap: 440,
  release: 220,
  run: 2700,
  tight: 28,
  curve: 0.12,
  alpha: 1.1,
  brightness: 1.15,
  dim: 1.15,
  swell: 0.15,
  tones: 0,
  soft: 1.2,
  dusk: 0.09,
}
const QUICK_TURN = {
  ...HOME_TURN,
  gather: 64,
  hold: 0.35,
  strike: 0.35,
  snap: 56,
  release: 155,
  run: 500,
  ramp: 65,
  rippleRun: 320,
}
const PALETTE = {
  dark: { a: [0.6845, 0.4668, 0.5485], b: [0.3523, 0.3275, 0.4449], c: [0.5, 0.5, 0.5], d: [0.8777, 0.2144, 0.525] },
  light: { a: [0.2145, 0.5587, 0.8347], b: [0.258, 0.2285, 0.173], c: [0.5, 0.5, 0.5], d: [0.3511, 0.9302, 0.6401] },
}

/** The kit's turn, fetched when the switch is first reached for (not every page has the kit loaded). */
const sweep = () => import('@/components/liquid-glass/glass-sweep')
const canSweep = () => !document.hidden && typeof document.startViewTransition === 'function' &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches
export const warmTheme = () => { if (canSweep()) void sweep().catch(() => {}) }

function onHomePage() {
  // The standalone file preview routes inside the first hash.
  const path = location.protocol === 'file:' ? location.hash.slice(1).split(/[?#]/, 1)[0] : location.pathname
  return path === '/' || LOCALES.some(locale => path === '/' + locale || path === '/' + locale + '/')
}

// The control still shows the old theme during the import and the initial lean.
// Count reversals until the transition can apply them in order, before paint.
let pendingTurn: { presses: number; capture: AbortController } | undefined

/**
 * Turns the theme from a control that was pressed. Where no turn can play (reduced motion, no
 * WebGL, no view transitions, one already on the screen) the theme is set at once, as before.
 */
export function turnTheme(t: Theme, control: Element) {
  if (pendingTurn) {
    pendingTurn.presses++
    return
  }
  if (!canSweep()) return setTheme(t)
  const turn = { presses: 1, capture: new AbortController() }
  pendingTurn = turn
  const change = () => {
    if (pendingTurn !== turn) return
    let next = t
    for (let i = 0; i < turn.presses; i++) {
      setTheme(next)
      next = next === 'dark' ? 'light' : 'dark'
    }
  }
  sweep().then(
    ({ sweepFrom, sweepPage }) => {
      if (pendingTurn !== turn) return
      if (!control.isConnected || !canSweep()) return change()
      // Passing keep makes the control inert for the whole sweep.
      const { at, above, span } = sweepFrom(control, 'center')
      const home = onHomePage()
      const played = sweepPage({
        at, above, from: 'top', colors: null,
        ...(home ? {} : { span: Math.min(span ?? 190, 210) }),
        tune: { ...(home ? HOME_TURN : QUICK_TURN), palette: PALETTE[t] },
        work: Promise.resolve(), change,
      })
      if (!played) return change()
      // While the old page is frozen, hit testing can return <html> until
      // the transition's change callback runs. Only recover this toggle.
      document.addEventListener('click', event => {
        const root = document.documentElement
        if (event.target !== root || !root.hasAttribute('data-sweep') || !control.isConnected) return
        const box = control.getBoundingClientRect()
        if (event.clientX >= box.left && event.clientX < box.right &&
            event.clientY >= box.top && event.clientY < box.bottom) turn.presses++
      }, { signal: turn.capture.signal })
    },
    change,
  )
}

export function setTheme(t: Theme) {
  pendingTurn?.capture.abort()
  pendingTurn = undefined
  document.documentElement.setAttribute('data-theme', t)
  document.documentElement.style.colorScheme = t
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.setAttribute('content', BAR[t])
  try {
    localStorage.setItem(THEME_KEY, t)
  } catch {}
  listeners.forEach((l) => l())
  // The colours swap at once instead of smearing: the transitions the swap starts are finished as
  // soon as they are made, before a frame is drawn. A resize observer's first answer comes in the
  // next frame after its style and layout and before its paint, which is that moment, and the
  // browser then restyles only what was finished. A stylesheet that held every transition off did
  // the same, but taking it away again restyled the whole page a second time, two frames into the
  // turn; and working the new theme's styles out at once, to find its transitions, would do in the
  // middle of the turn's own task what the frame does anyway.
  const swap = new ResizeObserver(() => {
    swap.disconnect()
    for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish()
  })
  swap.observe(document.documentElement)
}
