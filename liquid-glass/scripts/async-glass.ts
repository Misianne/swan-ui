import { createHash } from 'node:crypto'
import type { Plugin } from 'vite'

// Site integration only. The kit, its raw examples and registry downloads retain
// their original code and provenance. An upstream change must be reviewed before
// reapplying this small scheduling change to a different engine.
const reviewedBlob = 'c2ce33a4d0cd8c2f3ffbc2048888c16dba810118'
const popupBlob = '2e627ac32579aabae20d28cf2fd8b2b205e3b33a'
const layerBlob = '649c118763c2e0986718508c9b0995f684431dca'
const lensBlob = 'ea9d2562a94ba309a80366dcbdfa9003d447a6a8'
const schedule = "import { catalogGlass, isCatalog } from '@/site/controls/first-glass'\n"

// The same effects still bind press, drag and keyboard handlers immediately.
// Defer only the WebGL context used by the three reviewed view types.
export function deferredLens(source: string, layer: boolean): string | null {
  const original = source.replace(/\r\n/g, '\n')
  const hash = createHash('sha1').update('blob ' + Buffer.byteLength(original) + '\0').update(original).digest('hex')
  if (hash !== (layer ? layerBlob : lensBlob)) return null
  return schedule + original.replace('disabled ? null : getGlassEngine()', 'disabled ? null : catalogGlass(getGlassEngine)')
}

// If WebP is unavailable (including the file viewer), the inert preview
// scales a whole demo. The popup canvas is inside that scaled element.
// Its local box must not include the parent's zoom a second time.
export function posterPopup(source: string): string | null {
  const original = source.replace(/\r\n/g, '\n')
  const hash = createHash('sha1').update('blob ' + Buffer.byteLength(original) + '\0').update(original).digest('hex')
  if (hash !== popupBlob) return null
  return schedule + original
    .replace('    engine = getGlassEngine()', '    engine = catalogGlass(getGlassEngine)')
    .replace('    const e = getGlassEngine()', `    const pendingPaint = !ready && isCatalog()
    if (pendingPaint) el.dataset.glassOff = ''
    const e = catalogGlass(getGlassEngine)`)
    // A menu already open in CSS must not disappear and replay its entrance
    // when the first GPU frame arrives. Use the existing instant keyboard path.
    .replace('const snap = still || (now !== wasOpen && byKey)',
      "const snap = still || (now !== wasOpen && byKey) || (now && !wasOpen && content?.hasAttribute('data-glass-off'))")
    .replace('        panelDrawn = true', '        panelDrawn = true\n        if (pendingPaint) delete el.dataset.glassOff')
    .replace('  let host: HTMLElement | null = null', '  let host: HTMLElement | null = null\n  let poster = false')
    .replace('    host = el\n', "    host = el\n    poster = !!el.closest('.sw-poster[inert] .sw-sample')\n")
    .replace('const a = sc === 1 && stretch.x === 1 && stretch.y === 1 ? r', 'const a = !poster && sc === 1 && stretch.x === 1 && stretch.y === 1 ? r')
}

export function asyncEngine(source: string): string | null {
  const original = source.replace(/\r\n/g, '\n')
  const hash = createHash('sha1').update('blob ' + Buffer.byteLength(original) + '\0').update(original).digest('hex')
  if (hash !== reviewedBlob) return null
  const from = original.indexOf('  gl.linkProgram(program)')
  const first = original.indexOf('  // Shared canvases for textured lenses:', from)
  const sampler = original.indexOf("  gl.uniform1i(gl.getUniformLocation(program, 'uBack')")
  const samplerEnd = original.indexOf('  /**', sampler)
  const frost = original.indexOf("  gl.uniform1i(gl.getUniformLocation(program, 'uFrostPic')")
  const frostEnd = original.indexOf('  /**', frost)
  if (from < 0 || first <= from || sampler <= first || samplerEnd <= sampler || frost <= samplerEnd || frostEnd <= frost) return null

  // Request KHR before linking. Anything that queries the linked program,
  // including attributes or uniforms, would otherwise wait for the GPU.
  const setup = original.slice(from + '  gl.linkProgram(program)\n'.length, first)
    .replace('const attr =', 'attr =') + original.slice(sampler, samplerEnd) +
    original.slice(frost, frostEnd).replace('const frostPassAt =', 'frostPassAt =')
  const start = [
    '  gl.linkProgram(program)',
    '  let attr = 0',
    '  let frostPassAt: WebGLUniformLocation | null = null',
    '  let ready = !parallel',
    '  const initialize = () => {',
    setup.trimEnd().split('\n').map(line => '  ' + line).join('\n'),
    '    return true',
    '  }',
    '  if (ready && !initialize()) return null',
    '  if (parallel) gl.flush()',
    '',
  ].join('\n')
  const wait = [
    '  if (parallel) {',
    '    const poll = () => {',
    '      if (dead || gl.isContextLost()) return',
    '      if (!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {',
    '        window.setTimeout(poll, 32)',
    '        return',
    '      }',
    '      if (!initialize()) {',
    '        engine = null',
    '        for (const view of views) view.lost()',
    '        return',
    '      }',
    // Check the exact texture format used by the reflection mixer before
    // submitting the first batch of full-size glass draws. Asking afterwards
    // makes checkFramebufferStatus wait for every already-queued draw.
    '      const mix = MIRROR.fade > 0 && mixerOf()',
    '      if (mix) {',
    '        const sample: Picture = { tex: null, w: 0, h: 0 }',
    '        room(sample, 2, 2, true)',
    '        gl.bindFramebuffer(gl.FRAMEBUFFER, mix.fbo)',
    '        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sample.tex, 0)',
    '        mix.sure = !!sample.tex && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE',
    '        gl.bindFramebuffer(gl.FRAMEBUFFER, null)',
    '        gl.deleteTexture(sample.tex)',
    '      }',
    '      ready = true',
    '      meltsChanged = true',
    '      invalidateAll()',
    '    }',
    '    requestAnimationFrame(poll)',
    '  }',
    '',
  ].join('\n')
  // Keep the original per-view springs, press listeners and drive() callbacks
  // running while the compiler works. The first successful draw removes the
  // built-in CSS fallback. No view is marked drawn just because it was added.
  // The tiny reflection thumbnail is read immediately by glanceOf(). Keep
  // this one shared 2D canvas CPU-readable, or each simultaneous gallery
  // button forces another synchronous GPU readback of the previous frame.
  return (original.slice(0, from) + start + original.slice(first, sampler) +
    original.slice(samplerEnd, frost) + original.slice(frostEnd))
    .replace('  if (!gl) return null\n  const compile =', "  if (!gl) return null\n  const parallel = gl.getExtension('KHR_parallel_shader_compile')\n  const compile =")
    // Only the first paint of a cold catalog is staggered. All live views,
    // open popups and pointer-driven animations keep the normal timing.
    .replace('  const frame = (now: number) => {', `  const catalogRoute = () => typeof location !== 'undefined' && !window.frameElement &&
    location.protocol !== 'file:' && /^\\/(?:(?:en|zh|ja|ko|tr)\\/)?components\\/?$/.test(location.pathname)
  let warming = catalogRoute()
  let firstPaint = 0
  const frame = (now: number) => {
    if (warming && !catalogRoute()) warming = false
    firstPaint = 0`)
    .replace('    const m = read !== undefined ? read : v.lens(refresh)',
      `    if (warming && !shown.has(v) && !v.held && !v.choices && !v.canvas.closest('[data-glass-popup], dialog')) {
      if (firstPaint++ > 0) {
        v.dirty = true
        wake()
        return
      }
    }
    const m = read !== undefined ? read : v.lens(refresh)`)
    .replace('    if (relit) running = true', '    if (ready && firstPaint <= 1) warming = false\n    if (relit) running = true')
    // A transient catalog frame must not compile the glass shaders in
    // software on every hover. Request the upstream CSS fallback on such
    // devices. Neither the document nor a manual device preview opts in.
    .replace("glCanvas.getContext('webgl2', { alpha: true",
      "glCanvas.getContext('webgl2', { failIfMajorPerformanceCaveat: !!window.frameElement?.hasAttribute('data-swan-card'), alpha: true")
    // Avoid DOM lookups for distant lenses. A portal or dialog is an
    // independent surface, including when its controls overlap another layer.
    .replace('if (b === a || a.host.contains(b.host) || b.host.contains(a.host)) continue', 'if (b === a) continue')
    .replace('    for (const a of pool) {', `    const plane = (host: Element) => host.closest('dialog,[role="dialog"],[data-glass-popup],[data-swan-popup-root],.sw-poster[inert]')
    for (const a of pool) {`)
    .replace('if (k > 0.05) found.push', 'if (k > 0.05 && !a.host.contains(b.host) && !b.host.contains(a.host) && plane(a.host) === plane(b.host)) found.push')
    // Inert gallery fallbacks have no pointer interactions. Their detail
    // pages and the capture tool retain the full animation path.
    .replace('  const views = new Set<GlassView>()', '  const views = new Set<GlassView>()\n  const stills = new WeakSet<GlassView>()')
    .replace('      views.add(v)', `      views.add(v)
      if (v.canvas?.closest?.('.sw-poster[inert]') && !('__SWAN_CAPTURE_POSTERS__' in window)) stills.add(v)
      else stills.delete(v)`)
    .replace('const stepped = v.step(dt, still)', 'const stepped = v.step(dt, still || stills.has(v))')
    .replace('again || relight || fading', 'again || (relight && !stills.has(v)) || fading')
    .replace('  const layer = () => {', '  const layer = (read = false) => {')
    .replace("return { canvas, ctx: canvas.getContext('2d') }", "return { canvas, ctx: canvas.getContext('2d', read ? {willReadFrequently: true} : undefined) }")
    .replace('  const around = layer()', '  const around = layer(true)')
    // During startup, waiting for GPU readback to avoid a redundant blend
    // costs more than the blend itself. Keep painting every reflection,
    // let changes crossfade and resume the normal delta test once warm.
    .replace('  const AROUND_WAIT = 2000', '  const AROUND_WAIT = 2000\n  const compareAfter = performance.now() + AROUND_WAIT')
    .replace('const glanced = over > 0 ?', 'const glanced = over > 0 && now >= compareAfter ?')
    .replace('glanced && a.glance && unlike(glanced, a.glance)', 'over > 0 && (!glanced || !a.glance || unlike(glanced, a.glance))')
    .replace('      if (!v.visible) continue\n      const again', '      if (!ready || !v.visible) continue\n      const again')
    .replace('    if (melting && (due.length || regroup))', '    if (ready && melting && (due.length || regroup))')
    .replace('  return {\n    add: (v) => {', wait + '  return {\n    add: (v) => {')
}

export function asyncGlass(): Plugin {
  return {
    name: 'swan-async-glass', enforce: 'pre',
    transform(source, id) {
      if (this.environment.name !== 'client') return
      const path = id.replaceAll('\\','/')
      if (/\/src\/components\/liquid-glass\/glass-(?:layer|lens)\.tsx$/.test(path)) {
        const code = deferredLens(source, path.endsWith('/glass-layer.tsx'))
        if (!code) {
          this.warn('Liquid Glass UI 镜片已更新。恢复原有挂载时机，请复核首屏调度。')
          return
        }
        return { code, map: null }
      }
      if (path.endsWith('/src/components/liquid-glass/glass-popup.tsx')) {
        const code = posterPopup(source)
        if (!code) {
          this.warn('Liquid Glass UI 的弹层已更改。请复核离线预览的缩放。')
          return
        }
        return { code, map: null }
      }
      if (!path.endsWith('/src/components/liquid-glass/engine.ts')) return
      const code=asyncEngine(source)
      if (!code) {
        this.warn('Liquid Glass UI 的引擎已更改。本站将使用原始初始化流程，请复核 scripts/async-glass.ts。')
        return
      }
      return { code, map: null }
    },
  }
}
