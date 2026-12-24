import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { wait } from '../e2e/helpers/wait'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Runs a script to its end on the fake clock; a failure is its result. */
async function finished(run: Promise<unknown>): Promise<unknown> {
  const done = run.then(
    () => 'passed',
    (error: unknown) => String(error)
  )
  await vi.advanceTimersByTimeAsync(30_000)
  return done
}

const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
  left: x,
  top: y,
  right: x + width,
  bottom: y + height,
})

it('undoes the frame only after the release of its handle was handled', async () => {
  const crop = { rect: { w: 0.8 } }
  let released = false
  setTimeout(() => (released = true), 80)
  const code = probeSnippet(
    'pictureCrop',
    'for (let i = 0; i < 100 && view.editor.crop.rect.w >= 1',
    'const click = (label)'
  )
  await finished(
    runProbe(`${code}; undone()`, {
      wait,
      view: { editor: { crop } },
      undone: () => expect(released).toBe(true),
    })
  ).then((result) => expect(result).toBe('passed'))
})

it('catches two fingers resizing the frame as they lift', async () => {
  const view = { model: { zoom: 2 }, editor: { crop: { rect: { w: 1 } } } }
  const beforeFrame = JSON.stringify(view.editor.crop.rect)
  setTimeout(() => (view.editor.crop.rect = { w: 0.5 }), 80)
  const code = probeSnippet(
    'pictureCrop',
    'for (let i = 0; i < 100 && view.model.zoom <= beforeZoom',
    "view.contentEl.querySelector('.abele-picture-editor__zoom')"
  )
  expect(await finished(runProbe(code, { wait, view, beforeZoom: 1, beforeFrame }))).toContain(
    'resized the crop frame'
  )
})

it('ends a pinch across the background only after its release was handled', async () => {
  let handled = false
  const frame = { getBoundingClientRect: () => rect(0, 0, 100, 20) }
  const stage = { contains: () => true, getBoundingClientRect: () => rect(0, 0, 100, 200) }
  const thinView = {
    contentEl: { querySelector: (s: string) => (s.endsWith('__stage') ? stage : frame) },
  }
  const code = probeSnippet(
    'pictureCrop',
    'const pinchAcrossBoundary = async',
    'await pinchAcrossBoundary(1.5'
  )
  const result = finished(
    runProbe(`${code}; await pinchAcrossBoundary(1.5, () => true); done()`, {
      wait,
      thinView,
      quiet: async (find: () => typeof frame) => find().getBoundingClientRect(),
      document: { elementFromPoint: () => ({ closest: () => null }) },
      wc: {},
      nativeInputCommand: async (_: unknown, __: string, input: { type: string }) => {
        if (input.type === 'touchEnd') setTimeout(() => (handled = true), 80)
      },
      done: () => expect(handled).toBe(true),
    })
  )
  expect(await result).toBe('passed')
})
