import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const recoveryCss = readFileSync(new URL('../src/site/space/recovery.css', import.meta.url), 'utf8')
const signInCss = readFileSync(new URL('../src/site/sign-in.css', import.meta.url), 'utf8')
const stylesCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

function rulesOf(css) {
  const clean = stripComments(css)
  const rules = []
  let i = 0
  while (i < clean.length) {
    while (i < clean.length && /\s/.test(clean[i])) i++
    if (i >= clean.length) break
    if (clean[i] === '@') {
      const headStart = i
      while (i < clean.length && clean[i] !== '{' && clean[i] !== ';') i++
      if (clean[i] === ';') {
        i++
        continue
      }
      const atRule = clean.slice(headStart, i).trim()
      let depth = 0
      const bodyStart = i + 1
      do {
        if (clean[i] === '{') depth++
        else if (clean[i] === '}') depth--
        i++
      } while (i < clean.length && depth > 0)
      const inner = clean.slice(bodyStart, i - 1)
      for (const nested of rulesOf(inner)) {
        rules.push({ ...nested, atRule })
      }
      continue
    }
    const selStart = i
    while (i < clean.length && clean[i] !== '{') i++
    if (i >= clean.length) break
    const selector = clean.slice(selStart, i).trim()
    let depth = 0
    const bodyStart = i + 1
    do {
      if (clean[i] === '{') depth++
      else if (clean[i] === '}') depth--
      i++
    } while (i < clean.length && depth > 0)
    rules.push({ atRule: null, selector, body: clean.slice(bodyStart, i - 1).trim() })
  }
  return rules
}

test('找回密码弹窗内的玻璃按钮与找回态关闭按钮拥有可见 outline 键盘焦点环', () => {
  const rules = rulesOf(recoveryCss)
  const focusRule = rules.find(
    r =>
      r.atRule === null &&
      r.selector.includes('.swan-sign-in .sp-recover') &&
      r.selector.includes('button[data-glass-host]') &&
      r.selector.includes('.swan-sign-in:has(.sp-recover) .swan-sign-in-heading button[data-glass-host]:focus-visible'),
  )
  assert.ok(focusRule, '应在 recovery.css 中为找回表单玻璃按钮与找回态关闭按钮定义 :focus-visible 规则')
  assert.match(focusRule.body, /outline:\s*2px\s+solid\s+var\(--ring\)/)
  assert.match(focusRule.body, /outline-offset:\s*2px/)

  const pillRadiusRule = rules.find(
    r =>
      r.atRule === null &&
      r.selector === '.swan-sign-in .sp-recover :is(button[data-glass-host],.sp-group>button)',
  )
  assert.ok(pillRadiusRule, '胶囊按钮应在常态固定 9999px 圆角以与焦点环贴合')
  assert.match(pillRadiusRule.body, /border-radius:\s*9999px/)

  const closeRadiusRule = rules.find(
    r =>
      r.atRule === null &&
      r.selector === '.swan-sign-in:has(.sp-recover) .swan-sign-in-heading button[data-glass-host]',
  )
  assert.ok(closeRadiusRule, '圆形关闭按钮应在常态固定 50% 圆角以与圆形焦点环贴合')
  assert.match(closeRadiusRule.body, /border-radius:\s*50%/)

  // 确认 recovery.css 在 Tailwind 之后导入，未分层样式可稳定覆盖 GlassButton 的 outline-none。
  const twIdx = stylesCss.indexOf("@import 'tailwindcss'")
  const recIdx = stylesCss.indexOf("@import './site/space/recovery.css'")
  assert.ok(twIdx >= 0 && recIdx > twIdx)
})

test('高对比模式（forced-colors: active）下找回弹窗焦点环保持系统高亮轮廓', () => {
  const rules = rulesOf(recoveryCss)
  const forcedFocus = rules.find(
    r =>
      r.atRule &&
      /forced-colors:\s*active/.test(r.atRule) &&
      r.selector.includes('.swan-sign-in .sp-recover') &&
      r.selector.includes('button[data-glass-host]') &&
      r.selector.includes('.swan-sign-in:has(.sp-recover) .swan-sign-in-heading button[data-glass-host]:focus-visible'),
  )
  assert.ok(forcedFocus, '应在 @media (forced-colors: active) 中为找回弹窗按钮定义高对比焦点轮廓')
  assert.match(forcedFocus.body, /outline:\s*2px\s+solid\s+Highlight/)
  assert.match(forcedFocus.body, /outline-offset:\s*2px/)
})

function splitSelectors(selector) {
  const parts = []
  let depth = 0
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '(') depth++
    else if (ch === ')') depth--
    else if (ch === ',' && depth === 0) {
      parts.push(selector.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(selector.slice(start).trim())
  return parts.filter(Boolean)
}

test('焦点样式严格限定在找回弹窗作用域，不泄漏到全局玻璃按钮，且容器留白足以防止 4px 焦点环裁切', () => {
  const rules = rulesOf(recoveryCss)
  for (const rule of rules) {
    if (rule.selector.includes(':focus-visible')) {
      for (const s of splitSelectors(rule.selector)) {
        assert.ok(
          s.includes('.sp-recover') || s.includes('.swan-recover-back'),
          `不应在 recovery.css 中向找回弹窗外泄漏 :focus-visible 规则: ${s}`,
        )
      }
    }
  }

  // 2px outline + 2px offset = 4px 外扩；确认弹窗内容区内边距与滚动留白远大于 4px。
  assert.match(signInCss, /\.swan-sign-in-body\s*\{[^}]*scroll-padding-block:\s*1rem/)
  assert.match(signInCss, /\.swan-sign-in-content\s*\{[^}]*padding:\s*1\.375rem\s+clamp\(1\.25rem,\s*6vw,\s*2rem\)\s+1\.125rem/)
})
