import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Icon from '@/components/obsidian/Icon.vue'
import Button from '@/components/obsidian/Button.vue'

function touch(el: Element, type: string, x = 20, count = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const points = Array.from({ length: count }, (_, identifier) => ({
    identifier,
    clientX: x,
    clientY: 20,
  }))
  Object.assign(event, { touches: type === 'touchend' ? [] : points, changedTouches: points })
  el.dispatchEvent(event)
  return event
}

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
