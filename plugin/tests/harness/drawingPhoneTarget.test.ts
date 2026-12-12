import { expect, it, vi } from 'vitest'
import { tapDrawingPhoneTarget } from '../e2e/helpers/drawingPhoneTarget'

it('waits for a hittable center despite fractional layout movement', async () => {
  let frame = 0
  const send = vi.fn(async () => {})
  const target = document.createElement('button')
  document.body.append(target)
  target.getBoundingClientRect = () =>
    ({ left: 10 + (frame % 2) * 0.1, top: 20, width: 100, height: 80 }) as DOMRect
  const hit = vi
    .spyOn(document, 'elementFromPoint')
    .mockImplementation(() => (frame < 5 ? null : target))
  try {
    await tapDrawingPhoneTarget(
      () => target,
      send,
      async () => {
        frame++
      }
    )
    expect(frame).toBeGreaterThanOrEqual(5)
    expect(send).toHaveBeenCalledTimes(1)
  } finally {
    hit.mockRestore()
    target.remove()
  }
})

it('waits for the image and reacquires a replacement before the single touch', async () => {
  const first = document.createElement('img')
  const second = document.createElement('img')
  const rect = { left: 10, top: 20, width: 100, height: 80 } as DOMRect
  first.getBoundingClientRect = () => rect
  second.getBoundingClientRect = () => ({ ...rect, top: 40 })
  let current: Element | null = null
  let frames = 0
  const send = vi.fn(async () => {})
  const hit = vi.spyOn(document, 'elementFromPoint').mockImplementation(() => current ?? null)
  try {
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
  } finally {
    hit.mockRestore()
  }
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

it('never taps through an occluding element', async () => {
  const target = document.createElement('button')
  target.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 80 }) as DOMRect
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(document.body)
  const send = vi.fn()
  try {
    await expect(
      tapDrawingPhoneTarget(
        () => target,
        send,
        async () => {}
      )
    ).rejects.toThrow('Drawing phone target did not settle')
    expect(send).not.toHaveBeenCalled()
  } finally {
    hit.mockRestore()
  }
})
