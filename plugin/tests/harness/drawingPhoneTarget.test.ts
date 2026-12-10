import { expect, it, vi } from 'vitest'
import { tapDrawingPhoneTarget } from '../e2e/helpers/drawingPhoneTarget'

it('waits for the image and reacquires a replacement before the single touch', async () => {
  const first = document.createElement('img')
  const second = document.createElement('img')
  const rect = { left: 10, top: 20, width: 100, height: 80 } as DOMRect
  first.getBoundingClientRect = () => rect
  second.getBoundingClientRect = () => ({ ...rect, top: 40 })
  let current: Element | null = null
  let frames = 0
  const send = vi.fn(async () => {})
  await tapDrawingPhoneTarget(
    () => current,
    send,
    async () => {
      frames++
      current = frames < 3 ? first : second
    }
  )
  expect(send).toHaveBeenCalledExactlyOnceWith(60, 80)
  expect(frames).toBeGreaterThan(3)
})

it('never sends native input for an image that fails to mount', async () => {
  const send = vi.fn()
  await expect(
    tapDrawingPhoneTarget(
      () => null,
      send,
      async () => {}
    )
  ).rejects.toThrow('Drawing phone target did not settle')
  expect(send).not.toHaveBeenCalled()
})
