import { afterEach, expect, it, vi } from 'vitest'
import {
  menuAction,
  modalBounds,
  modalDetached,
  modalIsMoving,
  modalReady,
} from '../e2e/helpers/modalMotion'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('reports a geometry deadline even when the WebView stops delivering frames', async () => {
  vi.useFakeTimers()
  vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(42)
  const cancel = vi.spyOn(globalThis, 'cancelAnimationFrame')
  const modal = document.body.appendChild(document.createElement('div'))
  const ready = modalReady(modal)
  const settled = vi.fn()
  void ready.then(settled, settled)
  await vi.advanceTimersByTimeAsync(6000)
  expect(settled).toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringMatching(/animation frame/) })
  )
  expect(cancel).toHaveBeenCalledWith(42)
})

it('measures a native sheet after its opening translation ends, without hiding real overflow', async () => {
  const modal = document.createElement('div')
  document.body.append(modal)
  modal.getAnimations = () => []
  modal.style.transform = 'translateY(10px)'
  let layoutBottom = 852
  modal.getBoundingClientRect = () =>
    ({
      left: 0,
      top: modal.style.transform ? 69 : 59,
      width: 393,
      height: layoutBottom - 59,
      bottom: layoutBottom + (modal.style.transform ? 10 : 0),
    }) as DOMRect
  let frames = 0
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frames++
    if (frames === 3) modal.style.transform = ''
    queueMicrotask(() => callback(frames * 16))
    return frames
  })

  expect((await modalBounds(modal)).bottom).toBeLessThanOrEqual(852)
  expect(frames).toBeGreaterThanOrEqual(6)
  layoutBottom = 862
  expect((await modalBounds(modal)).bottom).toBe(862)
})

it('activates a menu item only after deferred loading and the opening spring settle', async () => {
  const menu = document.createElement('div')
  menu.className = 'menu'
  menu.getAnimations = () => []
  menu.getBoundingClientRect = () =>
    ({ left: 0, top: menu.style.transform ? 420 : 0, width: 200, height: 100 }) as DOMRect
  const item = document.createElement('div')
  item.className = 'menu-item'
  item.textContent = 'Rename…'
  menu.append(item)
  document.body.append(menu)
  let frames = 0,
    loaded = false
  const clicks: Array<{ loaded: boolean; transform: string }> = []
  item.addEventListener('click', () => clicks.push({ loaded, transform: menu.style.transform }))
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frames++
    if (frames === 1) menu.style.transform = 'translateY(420px)'
    if (frames === 2) loaded = true
    if (frames === 4) menu.style.transform = ''
    queueMicrotask(() => callback(frames * 16))
    return frames
  })
  await menuAction(menu, 'Rename…')
  expect(clicks).toEqual([{ loaded: true, transform: '' }])
  expect(frames).toBeGreaterThanOrEqual(7)
})

it('does not measure an opening sheet before its inline spring settles', async () => {
  const modal = document.createElement('div')
  document.body.append(modal)
  modal.getAnimations = () => []
  modal.style.transform = 'translateY(700px)'
  let frames = 0
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frames++
    if (frames === 3) modal.style.transform = ''
    queueMicrotask(() => callback(frames * 16))
    return frames
  })
  await modalReady(modal)
  expect(frames).toBeGreaterThanOrEqual(5)
})

it('waits for the backdrop container, even after its content was removed', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  let frames = 0
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    frames++
    if (frames === 3) container.remove()
    queueMicrotask(() => callback(frames * 16))
    return frames
  })
  await modalDetached(container)
  expect(container.isConnected).toBe(false)
  expect(frames).toBe(3)
})

it('recognizes a host spring with no Web Animation records', () => {
  const modal = document.createElement('div')
  modal.getAnimations = () => []
  modal.style.transform = 'translateY(700px)'
  expect(modalIsMoving(modal)).toBe(true)
  modal.style.transform = ''
  expect(modalIsMoving(modal)).toBe(false)
})

it('ignores indefinite status motion but waits for finite chrome motion', () => {
  const modal = document.createElement('div')
  modal.getAnimations = () =>
    [
      {
        playState: 'running',
        effect: { getTiming: () => ({ iterations: Infinity }) },
      },
    ] as Animation[]
  expect(modalIsMoving(modal)).toBe(false)
  modal.getAnimations = () =>
    [
      {
        playState: 'running',
        effect: { getTiming: () => ({ iterations: 1 }) },
      },
    ] as Animation[]
  expect(modalIsMoving(modal)).toBe(true)
})

it('chooses a registered native menu item without waiting for a detached root to animate', async () => {
  const menu = document.createElement('div')
  const item = menu.appendChild(document.createElement('button'))
  item.className = 'menu-item'
  item.textContent = 'Sample'
  const click = vi.fn()
  item.onclick = click
  await menuAction(menu, 'Sample', [menu])
  expect(click).toHaveBeenCalledOnce()
})
