import { mount } from '@vue/test-utils'
import { defineComponent, ref, nextTick } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import Icon from '@/components/obsidian/Icon.vue'
import Button from '@/components/obsidian/Button.vue'

// happy-dom does not generate the browser's focus transfer and compatibility events.
it.each([Icon, Button])('leaves editor widget presses to native focus transfer', (component) => {
  for (const widgetClass of [
    'abele-task-widget-container',
    'abele-task-header-widget-container',
    'abele-footer-widget-container',
  ]) {
    const editor = document.createElement('div')
    editor.className = 'cm-editor'
    const content = document.createElement('div')
    content.className = 'cm-content'
    content.contentEditable = 'true'
    content.tabIndex = -1
    const widget = document.createElement('div')
    widget.className = widgetClass
    widget.tabIndex = -1
    editor.append(content)
    content.append(widget)
    document.body.append(editor)
    const action = vi.fn()
    const view = mount(component, {
      attachTo: widget,
      props: { text: 'Sample', tooltip: 'Sample', onClick: action },
    })
    try {
      for (const typing of [false, true]) {
        action.mockClear()
        if (typing) content.focus()
        touch(view.element, 'touchstart')
        const end = touch(view.element, 'touchend')
        expect(end.defaultPrevented).toBe(false)
        expect(action).not.toHaveBeenCalled()
        view.element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        widget.focus()
        view.element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
        gestureNow++
        view.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
        expect(document.activeElement).toBe(widget)
        expect(action).toHaveBeenCalledOnce()
      }
    } finally {
      view.unmount()
      editor.remove()
    }
  }
})

it.each([Icon, Button])('preserves native delivery on Canvas surfaces', (component) => {
  for (const surface of [
    'abele-canvas-viewer',
    'abele-canvas-chrome',
    'abele-canvas-publication-review',
  ]) {
    const host = document.createElement('div')
    host.className = surface
    document.body.append(host)
    const action = vi.fn()
    const delivered = vi.fn()
    host.addEventListener('click', delivered)
    const view = mount(component, {
      attachTo: host,
      props: { text: 'Sample', tooltip: 'Sample', onClick: action },
    })
    try {
      touch(view.element, 'touchstart')
      expect(touch(view.element, 'touchend').defaultPrevented).toBe(false)
      expect(action).not.toHaveBeenCalled()
      expect(delivered).not.toHaveBeenCalled()
      const click = new MouseEvent('click', { bubbles: true, detail: 1 })
      gestureNow++
      view.element.dispatchEvent(click)
      expect(action).toHaveBeenCalledOnce()
      expect(delivered).toHaveBeenCalledExactlyOnceWith(click)
    } finally {
      view.unmount()
      host.remove()
    }
  }
})

// Events occur after mounting: Vue ignores bubbled events stamped no later than
// listener attachment. Hold and duplicate-click cases override time explicitly.
let gestureNow = 1000
beforeEach(() => {
  gestureNow = 1000
  vi.spyOn(Date, 'now').mockImplementation(() => gestureNow)
})
afterEach(() => {
  vi.restoreAllMocks()
})

function touch(el: Element, type: string, x = 20, count = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const points = Array.from({ length: count }, (_, identifier) => ({
    identifier,
    clientX: x,
    clientY: 20,
  }))
  Object.assign(event, { touches: type === 'touchend' ? [] : points, changedTouches: points })
  gestureNow++
  el.dispatchEvent(event)
  return event
}

it.each([Icon, Button])(
  'contains duplicate clicks without changing ordinary row clicks',
  async (component) => {
    const row = vi.fn()
    const action = vi.fn()
    const host = document.createElement('div')
    host.addEventListener('click', row)
    document.body.append(host)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    const view = mount(component, {
      attachTo: host,
      props: { text: 'Sample', tooltip: 'Sample', onClick: action },
    })
    try {
      touch(view.element, 'touchstart')
      touch(view.element, 'touchend')
      expect(row).toHaveBeenCalledOnce()
      await view.trigger('click', { detail: 1 })
      expect(row).toHaveBeenCalledOnce()
      expect(action).toHaveBeenCalledOnce()
      now.mockReturnValue(1800)
      await view.trigger('click', { detail: 1 })
      expect(row).toHaveBeenCalledTimes(2)
      expect(action).toHaveBeenCalledTimes(2)
    } finally {
      now.mockRestore()
      view.unmount()
      host.remove()
    }
  }
)

it('rechecks the action after a blur commit disables it', async () => {
  const action = vi.fn()
  const Form = defineComponent({
    components: { Button },
    setup() {
      return { disabled: ref(false), action }
    },
    template:
      '<div class="abele-sample-form"><input @blur="disabled = true"><Button text="Apply" :disabled="disabled" @click="action" /></div>',
  })
  const view = mount(Form, { attachTo: document.body })
  try {
    view.get('input').element.focus()
    const button = view.get('button').element
    touch(button, 'touchstart')
    touch(button, 'touchend')
    await nextTick()
    expect(button.disabled).toBe(true)
    expect(action).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})

it.each([Icon, Button])('keeps focus for actions explicitly marked to keep it', (component) => {
  const action = vi.fn()
  const host = document.createElement('div')
  host.className = 'abele-sample-form'
  const input = document.createElement('textarea')
  host.append(input)
  document.body.append(host)
  const view = mount(component, {
    attachTo: host,
    props: { text: 'Sample', tooltip: 'Sample', onClick: action },
    attrs: { 'data-keeps-focus': '' },
  })
  try {
    input.focus()
    touch(view.element, 'touchstart')
    touch(view.element, 'touchend')
    expect(document.activeElement).toBe(input)
    expect(action).toHaveBeenCalledOnce()
  } finally {
    view.unmount()
    host.remove()
  }
})

it('drops the pending activation when a blur commit closes its form', async () => {
  const action = vi.fn()
  const Form = defineComponent({
    components: { Button },
    setup() {
      return { open: ref(true), action }
    },
    template:
      '<div v-if="open" class="abele-sample-form"><input @blur="open = false"><Button text="Apply" @click="action" /></div>',
  })
  const view = mount(Form, { attachTo: document.body })
  try {
    view.get('input').element.focus()
    const button = view.get('button').element
    touch(button, 'touchstart')
    touch(button, 'touchend')
    await nextTick()
    expect(button.isConnected).toBe(false)
    expect(action).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})

it.each([Icon, Button])(
  'activates a shared control on touchend without a compatibility click',
  async (component) => {
    const click = vi.fn()
    const view = mount(component, { props: { text: 'Sample', tooltip: 'Sample', onClick: click } })
    touch(view.element, 'touchstart')
    expect(click).not.toHaveBeenCalled()
    expect(touch(view.element, 'touchend').defaultPrevented).toBe(true)
    expect(click).toHaveBeenCalledOnce()
    await view.trigger('click', { detail: 1 })
    expect(click).toHaveBeenCalledOnce()
    await view.trigger('click', { detail: 0 })
    expect(click).toHaveBeenCalledTimes(2)
    view.unmount()
  }
)

it.each(['drag', 'cancel', 'multiple', 'hold', 'disabled'])(
  'does not activate after %s',
  async (gesture) => {
    const click = vi.fn()
    const view = mount(Icon, { props: { tooltip: 'Sample', onClick: click } })
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    touch(view.element, 'touchstart')
    if (gesture === 'drag') touch(view.element, 'touchmove', 60)
    if (gesture === 'cancel') touch(view.element, 'touchcancel')
    if (gesture === 'multiple') touch(view.element, 'touchstart', 20, 2)
    if (gesture === 'hold') now.mockReturnValue(2000)
    if (gesture === 'disabled') await view.setProps({ disabled: true })
    touch(view.element, 'touchend')
    expect(click).not.toHaveBeenCalled()
    now.mockRestore()
    view.unmount()
  }
)

it('leaves decorative glyph touches to the enclosing control and retains click geometry', () => {
  const click = vi.fn()
  const view = mount(Button, {
    props: { text: 'Sample', onClick: click },
    slots: { default: Icon },
  })
  const glyph = view.get('.abele-obsidian-icon')
  touch(glyph.element, 'touchstart')
  touch(glyph.element, 'touchend')
  expect(click).toHaveBeenCalledOnce()
  view.unmount()

  const observed: MouseEvent[] = []
  const icon = mount(Icon, {
    props: {
      tooltip: 'Sample',
      onClick: (event: MouseEvent) => {
        observed.push(event)
      },
    },
  })
  touch(icon.element, 'touchstart', 35)
  touch(icon.element, 'touchend', 35)
  expect(observed[0]?.clientX).toBe(35)
  expect(observed[0]?.target).toBe(icon.element)
  icon.unmount()
})
