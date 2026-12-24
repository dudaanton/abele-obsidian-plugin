import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import TreeItem from '@/components/obsidian/TreeItem.vue'

describe('tree row action isolation', () => {
  it('opens desktop rename after a dismissed menu fades out but remains mounted', async () => {
    const menu = document.createElement('div')
    menu.className = 'menu'
    menu.style.opacity = '1'
    document.body.append(menu)
    const view = mount(TreeItem, {
      attachTo: document.body,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(view.find('[contenteditable]').exists()).toBe(false)
      menu.style.opacity = '0'
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true), {
        timeout: 1000,
      })
    } finally {
      view.unmount()
      menu.remove()
    }
  })
  it('does not count mutation bursts as settled sheet frames before return motion', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transform = 'translateY(20px)'
    const menu = document.createElement('div')
    menu.className = 'menu'
    menu.style.opacity = '1'
    const changed = document.createElement('div')
    sheet.append(menu, changed)
    document.body.append(sheet)
    let y = 20
    sheet.getBoundingClientRect = () => ({ x: 0, y, width: 320, height: 640 }) as DOMRect
    const frames: FrameRequestCallback[] = []
    const animationFrame = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const view = mount(TreeItem, {
      attachTo: sheet,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await Promise.resolve()
      menu.style.opacity = '0'
      for (let index = 0; index < 3; index++) {
        changed.style.width = `${index + 1}px`
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      expect(view.find('[contenteditable]').exists()).toBe(false)
      for (let index = 0; index < 10; index++) {
        const pending = frames.splice(0)
        pending.forEach((callback) => callback(performance.now()))
        if (index === 0) y = 10
        if (index === 1) y = 0
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true), {
        timeout: 1000,
      })
    } finally {
      view.unmount()
      animationFrame.mockRestore()
      cancelFrame.mockRestore()
      sheet.remove()
    }
  })
  it('opens rename after a phone sheet has settled with an inline transform', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transitionProperty = 'transform'
    sheet.style.transitionDuration = '300ms'
    sheet.style.transform = 'translateY(0px)'
    document.body.append(sheet)
    try {
      const view = mount(TreeItem, {
        attachTo: sheet,
        props: { text: 'Sample file', renaming: true },
      })
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true))
      view.unmount()
    } finally {
      sheet.remove()
    }
  })
  it('waits for a moving phone sheet before opening rename', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transitionProperty = 'transform'
    // Only the end event may finish this move; the fallback timer must not outrun a slow run.
    sheet.style.transitionDuration = '600s'
    sheet.style.transform = 'translateY(20px)'
    let moving = true
    let y = 20
    sheet.getBoundingClientRect = () => {
      if (moving) y += 5
      return { x: 0, y, width: 320, height: 640 } as DOMRect
    }
    document.body.append(sheet)
    const view = mount(TreeItem, {
      attachTo: sheet,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(view.find('[contenteditable]').exists()).toBe(false)
      sheet.style.transform = 'translateY(0px)'
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(view.find('[contenteditable]').exists()).toBe(false)
      const ended = new Event('transitionend', { bubbles: true })
      Object.defineProperty(ended, 'propertyName', { value: 'transform' })
      moving = false
      sheet.dispatchEvent(ended)
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true))
    } finally {
      view.unmount()
      sheet.remove()
    }
  })
  it('opens rename when a sheet settles at a nonzero transform without an end event', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transform = 'translateY(20px)'
    document.body.append(sheet)
    const view = mount(TreeItem, {
      attachTo: sheet,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true), {
        timeout: 1000,
      })
    } finally {
      view.unmount()
      sheet.remove()
    }
  })
  it('waits for rendered motion when the transition end event is skipped', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transitionProperty = 'transform'
    sheet.style.transitionDuration = '30ms'
    sheet.style.transform = 'translateY(20px)'
    let running = true
    sheet.getAnimations = () => [{ playState: running ? 'running' : 'finished' } as Animation]
    document.body.append(sheet)
    const view = mount(TreeItem, {
      attachTo: sheet,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await new Promise((resolve) => setTimeout(resolve, 30))
      sheet.style.transform = 'translateY(0px)'
      await new Promise((resolve) => setTimeout(resolve, 150))
      expect(view.find('[contenteditable]').exists()).toBe(false)
      running = false
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true))
    } finally {
      view.unmount()
      sheet.remove()
    }
  })
  it('opens rename when a settled sheet has fractional geometry jitter', async () => {
    const sheet = document.createElement('div')
    sheet.className = 'modal'
    sheet.style.transform = 'translateY(20px)'
    let sample = 0
    sheet.getBoundingClientRect = () => {
      sample += 1
      return { x: sample % 2 ? 20 : 20.25, y: 40, width: 320, height: 640 } as DOMRect
    }
    document.body.append(sheet)
    const view = mount(TreeItem, {
      attachTo: sheet,
      props: { text: 'Sample file', renaming: true },
    })
    try {
      await vi.waitFor(() => expect(view.find('[contenteditable]').exists()).toBe(true), {
        timeout: 1000,
      })
    } finally {
      view.unmount()
      sheet.remove()
    }
  })
  it('keeps Enter on a child control native and does not navigate the row', async () => {
    const action = vi.fn()
    const view = mount(TreeItem, {
      props: { text: 'Sample file' },
      slots: { actions: '<button type="button">More</button>' },
    })
    const button = view.get('button')
    button.element.addEventListener('click', action)
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    button.element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(view.emitted('click')).toBeUndefined()
    await button.trigger('click')
    expect(action).toHaveBeenCalledOnce()
    expect(view.emitted('click')).toBeUndefined()
    view.unmount()
  })
})
