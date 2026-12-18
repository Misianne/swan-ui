import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createElement, Fragment } from 'react'
import { transformWithOxc } from 'vite'

const source = readFileSync(new URL('../../components/slide-navigator/src/index.tsx', import.meta.url), 'utf8')
const { code } = await transformWithOxc(source, 'index.tsx', {
  jsx: { runtime: 'classic', pragma: 'element', pragmaFrag: 'Fragment' },
})
const script = code.replace(/^import .*$/gm, '').replace(/^export (default )?/gm, '') + '\nSlideNavigator'
const slides = ['a', 'b', 'c', 'd', 'e'].map(id => ({
  id, title: id, content: createElement('input', { defaultValue: 'draft' }),
  thumbnail: createElement('span', { tabIndex: -1 }, id),
}))

// Keep hook state across renders and attach focus spies to the real thumbnail refs.
function fixture() {
  const slots = [], effects = [], changes = [], focused = []
  let cursor, stage, thumbs, counter
  const SlideNavigator = runInNewContext(script, {
    Fragment,
    element(type, props, ...children) {
      const node = createElement(type, props, ...children)
      if (props?.role === 'region') stage = node
      if (props?.['aria-controls']) thumbs.push(node)
      if (type === 'output') counter = node.props.children
      return node
    },
    useId: () => 'slides',
    useRef(initial) { return slots[cursor++] ??= { current: initial } },
    useState(initial) {
      const index = cursor++
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial
      return [slots[index], value => { slots[index] = value }]
    },
    useEffect(effect) { effects.push(effect) },
  })
  function render() {
    cursor = 0
    thumbs = []
    SlideNavigator({ slides, defaultValue: 'c', onChange: id => changes.push(id) })
    thumbs.forEach((thumb, i) => thumb.props.ref({ focus: () => focused.push(slides[i].id) }))
    for (const effect of effects.splice(0)) effect()
  }
  render()
  function press(currentTarget, key, options = {}) {
    let prevented = false
    currentTarget.props.onKeyDown({
      key, currentTarget, target: currentTarget, nativeEvent: {}, ...options,
      preventDefault() { prevented = true },
    })
    render()
    return { prevented, changes, focused, counter }
  }
  return { stage, thumbs, press }
}

const unchanged = { prevented: false, changes: [], focused: [], counter: '3 / 5' }
const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']

test('主画面输入框和自定义缩略图子元素的按键冒泡时保留默认操作和当前页', () => {
  const { stage, thumbs, press } = fixture()
  for (const key of keys) {
    assert.deepEqual(press(stage, key, { target: slides[2].content }), unchanged, key)
    assert.deepEqual(press(thumbs[2], key, { target: slides[2].thumbnail }), unchanged, key)
  }
})

test('主画面和缩略图放行已处理事件、输入法组合输入和修饰键', () => {
  const { stage, thumbs, press } = fixture()
  for (const owner of [stage, thumbs[2]]) {
    for (const options of [
      { defaultPrevented: true }, { nativeEvent: { isComposing: true } }, { nativeEvent: { keyCode: 229 } },
      { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
    ]) {
      assert.deepEqual(press(owner, 'ArrowRight', options), unchanged, JSON.stringify(options))
    }
  }
})

test('主画面从当前页导航，缩略图从聚焦按钮导航并移动焦点', () => {
  for (const [key, id] of Object.entries({
    ArrowRight: 'd', ArrowDown: 'd', ArrowLeft: 'b', ArrowUp: 'b', Home: 'a', End: 'e',
  })) {
    for (const fromThumb of [false, true]) {
      const { stage, thumbs, press } = fixture()
      assert.deepEqual(press(fromThumb ? thumbs[2] : stage, key), {
        prevented: true, changes: [id], focused: fromThumb ? [id] : [],
        counter: `${slides.findIndex(slide => slide.id === id) + 1} / 5`,
      }, key)
    }
  }
  const { thumbs, press } = fixture()
  assert.deepEqual(press(thumbs[0], 'ArrowRight'), {
    prevented: true, changes: ['b'], focused: ['b'], counter: '2 / 5',
  })
})
