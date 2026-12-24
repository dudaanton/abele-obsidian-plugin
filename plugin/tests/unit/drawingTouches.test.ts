/** Touches on a drawing open in a tab: who draws, and what a pinch or a palm leaves behind. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Platform, type App } from 'obsidian'
import { reactive } from 'vue'
import { DrawingSession } from '@/drawing/DrawingSession'
import { emptyDrawingModel, type DrawingModel } from '@/drawing/model'
import type { StrokeItem } from '@/drawing/items'
import { ImageInkView } from '@/drawing/ImageInkView'
import { PictureHistory } from '@/drawing/pictureSession'
import { wholePicture } from '@/drawing/crop'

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

const line = (id: string, y: number): StrokeItem => ({
  id,
  type: 'stroke',
  tool: 'pen',
  color: 'black',
  size: 2,
  points: [0, y, 0.5, 40, y, 0.5, 80, y, 0.5],
})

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

it.each([
  ['a pinch', 'touch'],
  ['a palm before the pencil', 'pen'],
])('leaves no stroke of %s', (_name, second) => {
  const { session, model, drag, send } = opened()
  session.setFinger(true)
  session.start()
  model.finger = true
  drag(1)
  send('pointerdown', 2, 200, second)
  expect(session.items.items).toHaveLength(0)
  expect(session.items.canUndo).toBe(false)
})

it('puts back what the eraser took before the second finger came', () => {
  const changed = vi.fn()
  const { session, model, drag, send } = opened(changed)
  session.load([line('a', 20), line('b', 21), line('c', 200)])
  session.setFinger(true)
  session.start()
  model.finger = true
  model.tool = 'eraser'
  drag(1)
  expect(session.items.items.map((i) => i.id)).toEqual(['c'])
  send('pointerdown', 2, 200)
  expect(session.items.items.map((i) => i.id)).toEqual(['a', 'b', 'c'])
  expect(session.items.canUndo).toBe(false)
  expect(changed).not.toHaveBeenCalled()
})

it('still keeps a line the system took back', () => {
  const { session, model, drag, send } = opened()
  session.setFinger(true)
  session.start()
  model.finger = true
  drag(1)
  send('pointercancel', 1, 60)
  expect(session.items.items).toHaveLength(1)
})

it('undoes and brings back text the bar was pressed over while it was typed', () => {
  const history = new PictureHistory()
  const editor = { crop: wholePicture(), dirty: false }
  history.reset(editor.crop, [])
  const record = () => history.record(editor.crop, session.items.items)
  const { session, model } = opened(record)
  const view = Object.assign(Object.create(ImageInkView.prototype) as ImageInkView, {
    history,
    editor,
    model,
    session,
  }) as unknown as { restoreEdit(redo: boolean): void }
  session.items.add([line('a', 20)])
  record()
  session.start()
  session.pick.editText({ x: 10, y: 10 }, null)
  document.querySelector('textarea')!.value = 'Sample label'
  const kinds = () => session.items.items.map((i) => i.type)
  view.restoreEdit(false)
  expect(kinds()).toEqual(['stroke'])
  view.restoreEdit(true)
  expect(kinds()).toEqual(['stroke', 'text'])
  expect(model.canRedo).toBe(false)
})
