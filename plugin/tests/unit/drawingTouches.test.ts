/** Touches on a drawing open in a tab: who draws, and what a pinch or a palm leaves behind. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Platform, type App } from 'obsidian'
import { reactive } from 'vue'
import { DrawingSession } from '@/drawing/DrawingSession'
import { emptyDrawingModel, type DrawingModel } from '@/drawing/model'

const sessions: DrawingSession[] = []
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  // Nothing here is about the paint: a context that takes every call and keeps nothing.
  const paint = new Proxy({}, { get: () => () => ({ width: 10 }), set: () => true })
  vi.stubGlobal('Path2D', function () {
    return paint
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(paint as never)
})
afterEach(() => {
  sessions.splice(0).forEach((session) => session.destroy())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Platform.isPhone = false
})

function opened(changed: () => void = () => {}) {
  const model: DrawingModel = reactive(emptyDrawingModel())
  const session = new DrawingSession(document.body, model, {
    app: {} as App,
    path: () => 'Pictures/sample.png',
    openNote: () => {},
    changed,
    stopped: () => {},
  })
  sessions.push(session)
  const send = (type: string, pointerId: number, x: number, pointerType = 'touch') =>
    session.surface.el.dispatchEvent(
      new PointerEvent(type, {
        pointerType,
        pointerId,
        clientX: x,
        clientY: 20,
        pressure: 0.5,
        buttons: type === 'pointerup' ? 0 : 1,
      })
    )
  const drag = (id: number) => {
    send('pointerdown', id, 10)
    for (let x = 20; x <= 60; x += 10) send('pointermove', id, x)
  }
  return { session, model, send, drag }
}

it('keeps a finger drawing where the editor asked for it, on a tablet too', () => {
  const { session, model, drag, send } = opened()
  session.setFinger(true)
  session.start()
  expect(model.finger).toBe(true)
  drag(1)
  send('pointerup', 1, 60)
  expect(session.items.items).toHaveLength(1)
  session.stop()
  session.start()
  expect(model.finger).toBe(true)
  // A pen takes over from its first touch on, and stays so.
  send('pointerdown', 2, 10, 'pen')
  send('pointerup', 2, 10, 'pen')
  expect(model.finger).toBe(false)
  session.stop()
  session.start()
  expect(model.finger).toBe(false)
})

it('goes by the device where nobody asked', () => {
  const { session, model } = opened()
  session.start()
  expect(model.finger).toBe(false)
  session.stop()
  Platform.isPhone = true
  session.start()
  expect(model.finger).toBe(true)
})
