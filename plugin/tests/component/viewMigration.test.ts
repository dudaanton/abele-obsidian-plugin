import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useTimelineDrag } from '@/composables/useTimelineDrag'
import { useFindKey } from '@/composables/useFindKey'
import { useOwnerVisibility } from '@/composables/useOwnerVisibility'
import { useDisplayClock } from '@/composables/useDisplayClock'
import {
  installFakeIntersectionObserver,
  scrollIntoView,
} from '../helpers/fakeIntersectionObserver'

it('moves already visible clocks together even without a new threshold crossing', () => {
  const frame = document.createElement('iframe')
  const leaf = document.createElement('div')
  leaf.className = 'workspace-leaf-content'
  document.body.append(frame, leaf)
  const win = frame.contentWindow!
  installFakeIntersectionObserver()
  Object.assign(win, { IntersectionObserver })
  const scope = effectScope()
  const stop = vi.fn()
  const register = vi.fn((_listener: (win: Window) => void) => stop)
  leaf.onWindowMigrated = register
  const added = vi.spyOn(win.document, 'addEventListener')
  const removed = vi.spyOn(win.document, 'removeEventListener')
  try {
    scope.run(() => {
      for (let i = 0; i < 3; i++) {
        const row = document.createElement('div')
        leaf.append(row)
        const visible = useOwnerVisibility(row)
        expect(scrollIntoView(row)).toBe(1)
        expect(visible.value).toBe(true)
        useDisplayClock('minute', visible, () => row.ownerDocument)
      }
    })
    expect(register).toHaveBeenCalledOnce()
    win.document.body.append(leaf)
    register.mock.calls[0][0](win)
    expect(added.mock.calls.filter(([name]) => name === 'visibilitychange')).toHaveLength(3)
    for (const row of leaf.children) expect(scrollIntoView(row)).toBe(1)
    document.body.append(leaf)
    register.mock.calls[0][0](window)
    expect(removed.mock.calls.filter(([name]) => name === 'visibilitychange')).toHaveLength(6)
    scope.stop()
    expect(stop).toHaveBeenCalledOnce()
  } finally {
    scope.stop()
    vi.restoreAllMocks()
    frame.remove()
    leaf.remove()
  }
})

it('moves drag and find listeners with a view and removes them on disposal', async () => {
  const frame = document.createElement('iframe')
  const el = document.createElement('div')
  document.body.append(frame, el)
  const win = frame.contentWindow!
  const listeners = new Set<(win: Window) => void>()
  el.onWindowMigrated = (fn) => {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  const scope = effectScope()
  const find = vi.fn()
  const added = vi.spyOn(win.document, 'addEventListener')
  const removed = vi.spyOn(win.document, 'removeEventListener')
  try {
    const root = shallowRef<HTMLElement | null>(null)
    scope.run(() => {
      useTimelineDrag(root, () => [])
      useFindKey(root, find)
    })
    root.value = el
    await nextTick()
    win.document.body.append(el)
    listeners.forEach((fn) => fn(win))
    const move = added.mock.calls.find(([type]) => type === 'pointermove')
    expect(move).toBeDefined()
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    win.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }))
    expect(find).toHaveBeenCalledOnce()
    document.body.append(el)
    listeners.forEach((fn) => fn(window))
    expect(removed).toHaveBeenCalledWith('pointermove', move![1])
    scope.stop()
    expect(listeners.size).toBe(0)
  } finally {
    scope.stop()
    vi.restoreAllMocks()
    frame.remove()
    el.remove()
  }
})
