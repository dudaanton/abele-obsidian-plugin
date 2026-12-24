import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HELD_FLASH, heldFlash } from '../e2e/helpers/heldFlash'
import { until, wait, WAIT_PRELUDE } from '../e2e/helpers/wait'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** A note whose flashed line can be moved off screen and lose its flash. */
function note(text: string) {
  const line = { top: 100, flashed: true }
  const el = {
    textContent: text,
    matches: () => true,
    getAttribute: () => 'blue',
    getBoundingClientRect: () => ({ top: line.top, bottom: line.top + 20 }),
  }
  const scroller = { scrollTop: 500, getBoundingClientRect: () => ({ top: 0, bottom: 600 }) }
  const view = {
    file: { path: 'sample.md' },
    getMode: () => 'preview',
    editor: { getValue: () => '', getCursor: () => ({ line: 0 }) },
    containerEl: {
      querySelector: () => scroller,
      querySelectorAll: () => (line.flashed ? [el] : []),
    },
  }
  return { line, view }
}

async function noteFlash(view: unknown) {
  const code = probeSnippet('bookNoteFlash', '/** Where the flashed blocks', 'const close = async')
  const done = runProbe<{ holds: boolean; flashed: number }>(
    `${WAIT_PRELUDE} ${HELD_FLASH} ${code}; return flashedOnScreen('sample.md', 'claim')`,
    { notesOf: () => [{ view }] }
  )
  await vi.advanceTimersByTimeAsync(20_000)
  return done
}

async function highlightFlash(view: unknown) {
  const code = probeSnippet('bookHighlights', 'const look = () => {', 'noteLeaf.detach()')
  const done = runProbe<{ visible: boolean; flashed: string[] }>(`${code}; return out[m]`, {
    nv: view,
    m: 'preview',
    out: {},
    until,
    wait,
    heldFlash,
  })
  await vi.advanceTimersByTimeAsync(20_000)
  return done
}

it('sees a note scrolled away from the line after it was first shown', async () => {
  const { line, view } = note('claim')
  setTimeout(() => (line.top = -5000), 1200)
  setTimeout(() => (line.flashed = false), 2500)
  expect(await noteFlash(view)).toMatchObject({ holds: false, flashed: 1 })
})

it('passes a line kept on screen, looked at before its flash ends', async () => {
  const { line, view } = note('claim')
  setTimeout(() => (line.flashed = false), 2500)
  expect(await noteFlash(view)).toMatchObject({ holds: true })
})

it('does not lose a line brought on screen late in its flash', async () => {
  const { line, view } = note('claim')
  line.top = -5000
  setTimeout(() => (line.top = 100), 1300)
  setTimeout(() => (line.flashed = false), 2500)
  expect(await noteFlash(view)).toMatchObject({ holds: true })
})

it('tells what it saw when the line never shows', async () => {
  const { line, view } = note('claim')
  line.flashed = false
  expect(await noteFlash(view)).toMatchObject({ open: true, flashed: 0, holds: false })
})

it('sees a highlight scrolled away after it was first shown', async () => {
  const { line, view } = note('claim')
  setTimeout(() => (line.top = -5000), 1200)
  setTimeout(() => (line.flashed = false), 2500)
  expect(await highlightFlash(view)).toMatchObject({ visible: false, flashed: ['blue:claim'] })
})

it('passes a highlight kept on screen', async () => {
  const { line, view } = note('claim')
  setTimeout(() => (line.flashed = false), 2500)
  expect(await highlightFlash(view)).toMatchObject({ visible: true, flashed: ['blue:claim'] })
})

it('waits for a note which cannot be looked at yet', async () => {
  let drawn = false
  setTimeout(() => (drawn = true), 300)
  const seen = heldFlash(
    () => {
      if (!drawn) throw Error('not drawn')
      return true
    },
    Boolean,
    Boolean
  )
  await vi.advanceTimersByTimeAsync(5000)
  expect(await seen).toBe(true)
})
