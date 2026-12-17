import type { Locale } from '../i18n'
import { cardDemo } from './preview-playback'

// Only run bundled, explicitly selected demos in their own window. In
// particular, neither Escape nor a synthetic press can reach the gallery.
export function startPreviewAutoplay(name: string, host: HTMLElement, locale: Locale) {
  if (!cardDemo(name) || host.ownerDocument !== document ||
    !window.frameElement?.hasAttribute('data-swan-card')) return

  let index = 0
  let timer = 0
  let frame = 0
  let disposed = false
  const get = (selector: string) => host.querySelector<HTMLElement>(selector)
  const all = (selector: string) => Array.from(host.querySelectorAll<HTMLElement>(selector))
  const later = (ms: number) => {
    if (!disposed) timer = window.setTimeout(step, ms)
  }
  const pointer = (target: HTMLElement, type: string, x: number, y: number) => {
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 41, pointerType: 'mouse', isPrimary: true,
      button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y,
    }))
  }
  const slide = (root: HTMLElement) => {
    const thumb = root.querySelector<HTMLElement>('[data-glass-slide="thumb"]') ?? root
    const box = thumb.getBoundingClientRect()
    const start = box.left + box.width / 2
    const y = box.top + box.height / 2
    const travel = Math.max(1, root.offsetWidth - root.offsetHeight) + 6
    pointer(root, 'pointerdown', start, y)
    const time = performance.now()
    const drag = (now: number) => {
      if (disposed || !root.isConnected) return
      const t = Math.max(0, Math.min(1, (now - time) / 4000))
      pointer(root, 'pointermove', start + t * travel, y)
      if (t < 1) frame = requestAnimationFrame(drag)
      else {
        pointer(root, 'pointerup', start + travel, y)
        later(3300)
      }
    }
    frame = requestAnimationFrame(drag)
  }
  const write = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (!setter) return
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const step = () => {
    if (disposed || !host.isConnected || document.hidden) return
    const n = index++
    switch (name) {
      case 'glass-slide-to-confirm-mirror': {
        const root = get('[role="slider"][data-state="idle"]')
        if (root) return slide(root)
        return later(400)
      }
      case 'switch':
      case 'checkbox':
        get('[role="switch"], [role="checkbox"], input[type="checkbox"]')?.click()
        break
      case 'glass-tabs-basic': {
        const tabs = all('[role="radio"], [role="tab"]')
        const current = tabs.findIndex(el => el.matches('[aria-checked="true"], [aria-selected="true"]'))
        tabs[(current + 1) % tabs.length]?.click()
        break
      }
      case 'glass-date-reel-basic': {
        const list = all('button:not([disabled])')
        list[n % list.length]?.click()
        break
      }
      case 'glass-button-group-basic': {
        const items = all('button')
        for (const [i, item] of items.entries()) {
          if (i === n % items.length) item.style.setProperty('--glass-open', '1')
          else item.style.removeProperty('--glass-open')
        }
        return later(1150)
      }
      case 'glass-button-clear': {
        const button = get('button')
        button?.animate([{ transform: 'scale(1)' }, { transform: 'scale(.92)', offset: .32 },
          { transform: 'scale(1.035)', offset: .7 }, { transform: 'scale(1)' }],
          { duration: 520, easing: 'ease-in-out' })
        break
      }
      case 'glass-input-basic':
      case 'glass-search-basic': {
        const input = host.querySelector<HTMLInputElement>('input:not([type="hidden"])')
        if (!input) return
        // The Turkish site renders the upstream English demo, including its search options.
        const word = name === 'glass-input-basic' ? 'hello@example.com'
          : { zh: '地图', ja: '地図', ko: '지도', en: 'Maps', tr: 'Maps' }[locale]
        const length = (n + 1) % (word.length + 1)
        write(input, word.slice(0, length))
        return later(length === word.length ? 1300 : length === 0 ? 800 : 115)
      }
      case 'range-slider': {
        const range = host.querySelector<HTMLInputElement>('input[type="range"]')
        if (!range) return
        const min = Number(range.min || 0)
        const max = Number(range.max || 100)
        write(range, String(Math.round(min + (max - min) * (n % 2 ? .25 : .8))))
        break
      }
      case 'glass-dialog-basic':
      case 'glass-popover-basic':
      case 'glass-dropdown-menu-basic':
      case 'glass-menu-basic':
      case 'glass-select-basic': {
        const trigger = get('button[aria-haspopup], button[aria-expanded], [role="combobox"]') ?? get('button')
        if (!(n % 2)) trigger?.click()
        else {
          const open = document.querySelector('[role="dialog"], [role="listbox"], [role="menu"], dialog[open]')
          if (open) open.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
          }))
          else if (trigger?.getAttribute('aria-expanded') === 'true') trigger.click()
        }
        return later(n % 2 ? 1000 : 1650)
      }
      case 'glass-toast-basic':
        get('button')?.click()
        return later(4500)
      case 'glass-action-button-basic':
      case 'glass-sweep-basic': {
        // These two upstream examples use local timers only.
        const buttons = all('button')
        const target = n % 2 ? buttons.at(-1) : buttons[0]
        target?.click()
        return later(n % 2 ? 1450 : 6900)
      }
      case 'glass-accordion-basic': {
        const triggers = all('button[aria-expanded]')
        triggers[n % triggers.length]?.click()
        break
      }
      // The marquee and badge already animate independently.
      default: return
    }
    later(1550)
  }
  const stop = () => {
    disposed = true
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    window.removeEventListener('pagehide', stop)
  }
  window.addEventListener('pagehide', stop)
  later(650)
  return stop
}
