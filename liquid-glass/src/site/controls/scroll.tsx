import { useEffect, useRef } from 'react'

// Leave the document as the scrolling element. Wheel, keys, touch, find in page,
// history restoration and scroll-linked animations all keep their usual owner.
export function SwanScroll() {
  const rail = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const track = rail.current
    const thumb = track?.firstElementChild as HTMLElement | null
    const root = document.documentElement
    const page = document.scrollingElement
    if (!track || !thumb || !page) return

    let frame = 0
    let timer = 0
    let overflowTimer = 0
    let moving = false
    let hideAt = 0
    let max = 0
    let travel = 0
    let trackTop = 0
    let dirtyLayout = false
    let dirtyScroll = false
    let empty: boolean | undefined
    let heightText = ''
    let transformText = ''
    let positionText = ''
    let grip: number | undefined
    let pointer: number | undefined

    const hide = () => {
      timer = 0
      const remaining = hideAt - performance.now()
      if (remaining > 0) {
        timer = window.setTimeout(hide, remaining)
        return
      }
      if (moving) {
        moving = false
        delete track.dataset.moving
        // An absolute child can grow or shrink the scrollable overflow
        // without resizing body or html. Recheck once after this burst,
        // sharing a frame with any ResizeObserver notification.
        refreshLayout()
      }
    }
    const show = () => {
      hideAt = performance.now() + 920
      if (!moving) {
        moving = true
        track.dataset.moving = ''
      }
      if (!timer) timer = window.setTimeout(hide, 920)
    }
    const measureLayout = () => {
      if (overflowTimer) {
        clearTimeout(overflowTimer)
        overflowTimer = 0
      }
      dirtyLayout = false
      const height = root.clientHeight
      max = Math.max(0, page.scrollHeight - height)
      const length = track.clientHeight
      const total = height + max
      const size = total > 0 ? Math.min(length, Math.max(36, Math.round(length * height / total))) : 0
      travel = Math.max(0, length - size)
      const nextEmpty = !max || !travel
      if (empty !== nextEmpty) {
        empty = nextEmpty
        track.toggleAttribute('data-empty', nextEmpty)
      }
      const nextHeight = size + 'px'
      if (heightText !== nextHeight) {
        heightText = nextHeight
        thumb.style.height = nextHeight
      }
      if (pointer !== undefined) trackTop = track.getBoundingClientRect().top
    }
    const paintScroll = (allowRemeasure: boolean) => {
      dirtyScroll = false
      const top = page.scrollTop
      // Recover if scrollHeight grew without firing ResizeObserver on body or root.
      if (allowRemeasure && top > max) measureLayout()
      const ratio = max ? Math.max(0, Math.min(1, top / max)) : 0
      const nextTransform = 'translate3d(0,' + (ratio * travel).toFixed(2) + 'px,0)'
      if (transformText !== nextTransform) {
        transformText = nextTransform
        thumb.style.transform = nextTransform
      }
      if (pointer !== undefined) {
        const nextPosition = Math.round(ratio * 100) + '%'
        if (positionText !== nextPosition) {
          positionText = nextPosition
          thumb.dataset.position = nextPosition
        }
      }
    }
    const flush = () => {
      frame = 0
      const remeasure = dirtyLayout
      if (remeasure) measureLayout()
      if (remeasure || dirtyScroll) paintScroll(!remeasure)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const refreshLayout = () => {
      dirtyLayout = true
      schedule()
    }
    // Out-of-flow content can change scrollHeight without resizing an observed
    // box. Coalesce idle changes, leaving active scroll bursts to hide().
    const checkOverflow = () => {
      if (moving || dirtyLayout || overflowTimer) return
      overflowTimer = window.setTimeout(() => {
        overflowTimer = 0
        if (!moving) refreshLayout()
      }, 160)
    }
    const outsideRail = ({ target }: MutationRecord | Event) => target !== track && target !== thumb
    const contentChanged = (event: Event) => {
      if (outsideRail(event)) checkOverflow()
    }
    const refreshScroll = () => {
      dirtyScroll = true
      schedule()
    }
    const scroll = () => {
      refreshScroll()
      show()
    }
    const move = (e: PointerEvent) => {
      if (pointer !== e.pointerId || grip === undefined || !travel) return
      const y = e.clientY - trackTop - grip
      window.scrollTo({ top: max * Math.max(0, Math.min(1, y / travel)), behavior: 'instant' })
    }
    const start = (e: PointerEvent) => {
      if (e.button !== 0 || pointer !== undefined || e.pointerType === 'touch') return
      if (frame) {
        cancelAnimationFrame(frame)
        frame = 0
      }
      measureLayout()
      paintScroll(false)
      if (!travel || !max) return
      e.preventDefault()
      trackTop = track.getBoundingClientRect().top
      const box = thumb.getBoundingClientRect()
      pointer = e.pointerId
      const nextPosition = Math.round(Math.max(0, Math.min(1, page.scrollTop / max)) * 100) + '%'
      positionText = nextPosition
      thumb.dataset.position = nextPosition
      grip = e.clientY >= box.top && e.clientY <= box.bottom ? e.clientY - box.top : box.height / 2
      track.setPointerCapture(e.pointerId)
      root.dataset.swanDragging = ''
      show()
      move(e)
    }
    const finish = () => {
      pointer = grip = undefined
      positionText = ''
      delete root.dataset.swanDragging
      delete thumb.dataset.position
    }

    root.dataset.swanScroll = ''
    const observer = new ResizeObserver(refreshLayout)
    observer.observe(document.body)
    observer.observe(root)
    observer.observe(track)
    const mutations = new MutationObserver(records => {
      if (!moving && records.some(outsideRail)) checkOverflow()
    })
    const contentAttributes = ['class', 'style', 'hidden', 'open', 'data-state', 'height', 'width']
    mutations.observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: contentAttributes, attributes: true,
    })
    // [data-state] and root class/style can reveal out-of-flow content without
    // resizing body or html. Watch only the root element itself with the same
    // attribute whitelist; swanScroll/swanDragging dataset writes are not matched.
    mutations.observe(root, { attributes: true, attributeFilter: contentAttributes })
    const contentEvents = ['load', 'transitionend', 'animationend']
    for (const type of contentEvents) window.addEventListener(type, contentChanged, true)
    window.addEventListener('resize', refreshLayout)
    window.addEventListener('scroll', scroll, { passive: true })
    window.addEventListener('blur', finish)
    window.addEventListener('pageshow', refreshLayout)
    track.addEventListener('pointerdown', start)
    track.addEventListener('pointermove', move)
    track.addEventListener('lostpointercapture', finish)
    measureLayout()
    paintScroll(false)
    return () => {
      finish()
      delete root.dataset.swanScroll
      delete track.dataset.moving
      observer.disconnect()
      mutations.disconnect()
      for (const type of contentEvents) window.removeEventListener(type, contentChanged, true)
      clearTimeout(overflowTimer)
      cancelAnimationFrame(frame)
      clearTimeout(timer)
      window.removeEventListener('resize', refreshLayout)
      window.removeEventListener('scroll', scroll)
      window.removeEventListener('blur', finish)
      window.removeEventListener('pageshow', refreshLayout)
      track.removeEventListener('pointerdown', start)
      track.removeEventListener('pointermove', move)
      track.removeEventListener('lostpointercapture', finish)
    }
  }, [])
  return <div className="swan-rail" aria-hidden="true" data-glass-skip="" ref={rail}><span /></div>
}
