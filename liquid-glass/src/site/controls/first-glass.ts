import type { GlassEngine, GlassView } from '@/components/liquid-glass/engine'

export function isCatalog() {
  return !window.frameElement && location.protocol !== 'file:' &&
    /^\/(?:(?:en|zh|ja|ko|tr)\/)?components\/?$/.test(location.pathname)
}

function afterPaint(start: () => void) {
  let idle = 0
  let timeout = 0
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      // An idle callback alone can run on the first frame while the GPU
      // is still busy rasterizing posters. Leave that first batch a turn.
      timeout = window.setTimeout(() => {
        if (typeof window.requestIdleCallback === 'function') {
          idle = window.requestIdleCallback(start, { timeout: 250 })
        } else start()
      }, 420)
    })
  })
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timeout)
    if (idle) window.cancelIdleCallback(idle)
  }
}

// The interaction effects must run immediately, including drag targets and
// press/release gates. Only queue their drawings until the shared GPU exists.
// An unmounted view can be removed even before the first frame.
export function createCatalogGlass() {
  const pending = new Set<GlassView>()
  let engine: GlassEngine | null | undefined
  let cancel: (() => void) | undefined
  let create: () => GlassEngine | null
  let probe: CanvasRenderingContext2D | null | undefined

  function start() {
    cancel?.()
    cancel = undefined
    if (engine === undefined) engine = create()
    for (const view of pending) {
      pending.delete(view)
      if (engine) engine.add(view)
      else view.lost()
    }
    probe = undefined
    return engine
  }

  const drawing: GlassEngine = {
    add(view) {
      if (engine) return engine.add(view)
      if (engine === null) return view.lost()
      pending.add(view)
      cancel ??= afterPaint(start)
    },
    remove(view) {
      if (engine) return engine.remove(view)
      if (pending.delete(view) && !pending.size) {
        cancel?.()
        cancel = undefined
        probe = undefined
      }
    },
    wake() { engine?.wake() },
    light(view, how) { engine?.light(view, how) },
    lit(view) { return engine?.lit(view) ?? false },
    drive(step) { return start()?.drive(step) ?? (() => {}) },
    resolveColor(css) {
      if (engine) return engine.resolveColor(css)
      // GlassLens measures computed CSS colours before the first draw.
      // This single CPU pixel does not need a WebGL context.
      if (probe === undefined) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        probe = canvas.getContext('2d', { willReadFrequently: true })
      }
      if (!probe) return [1, 1, 1, 1]
      probe.clearRect(0, 0, 1, 1)
      probe.fillStyle = css
      probe.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
      return [r / 255, g / 255, b / 255, a / 255]
    },
  }
  return (get: () => GlassEngine | null) => {
    // The upstream getter owns context loss and recovery. A newly mounted
    // view must not use the queue's reference to a previous, lost context.
    if (engine !== undefined) return get()
    create = get
    // The header can survive a route change. Do not leave it in the queue
    // on detail pages, or delay a return from a page that already drew glass.
    return isCatalog() ? drawing : start()
  }
}

export const catalogGlass = createCatalogGlass()
