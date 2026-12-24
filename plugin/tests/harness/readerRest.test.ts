import { describe, expect, it } from 'vitest'
import { READER_REST, readerRest } from '../e2e/helpers/readerRest'

function book() {
  const frame = { left: 10, top: 20, width: 300, height: 400 }
  const doc = {
    readyState: 'complete',
    fonts: { status: 'loaded' },
    defaultView: { frameElement: { getBoundingClientRect: () => frame } },
  }
  const renderer = { start: 300, size: 300, getContents: () => [{ doc, index: 0 }] }
  const view = {
    model: { status: 'ready' },
    reading: {},
    layout: { requested: 1, completed: 1, error: null as string | null },
    engine: { lastLocation: { cfi: 'epubcfi(/6/2)' }, renderer },
  }
  return {
    frame,
    doc,
    renderer,
    view: view as unknown as Parameters<typeof readerRest>[0] extends () => infer V ? V : never,
    raw: view,
  }
}

function clock() {
  let at = 0
  const steps: ((at: number) => void)[] = []
  return {
    now: () => at,
    pause: async () => {
      at += 50
      for (const step of steps) step(at)
    },
    each: (step: (at: number) => void) => steps.push(step),
  }
}

describe('a reader page at rest', () => {
  it('waits for the newest layout, not one an older request completed', async () => {
    const { view, raw } = book()
    const time = clock()
    raw.layout.requested = 2
    time.each((at) => {
      if (at === 600) raw.layout.completed = 2
    })
    await readerRest(() => view, {}, time.pause, time.now)
    expect(time.now()).toBeGreaterThanOrEqual(600)
  })

  it('waits for a page still sliding to its place', async () => {
    const { view, raw } = book()
    const time = clock()
    time.each((at) => {
      if (at <= 300) raw.engine.renderer.start = 300 + at
    })
    await readerRest(() => view, {}, time.pause, time.now)
    expect(time.now()).toBeGreaterThanOrEqual(450)
  })

  it('does not take the chapter before for the one asked for', async () => {
    const { view } = book()
    const time = clock()
    await expect(
      readerRest(() => view, { index: 3, ms: 500, label: 'Chapter 4' }, time.pause, time.now)
    ).rejects.toThrow('Chapter 4 did not come to rest: chapter 3')
  })

  it('waits for the outcome asked for, and names it when it never comes', async () => {
    const { view } = book()
    const time = clock()
    let drawn = false
    time.each((at) => {
      if (at === 400) drawn = true
    })
    await readerRest(() => view, { until: () => drawn }, time.pause, time.now)
    expect(time.now()).toBeGreaterThanOrEqual(550)
    await expect(
      readerRest(() => view, { until: () => false, ms: 200 }, time.pause, time.now)
    ).rejects.toThrow('the outcome of the step')
  })

  it('fails at once with the reason of a failed layout', async () => {
    const { view, raw } = book()
    const time = clock()
    raw.layout.error = 'Reader replaced during layout'
    await expect(readerRest(() => view, {}, time.pause, time.now)).rejects.toThrow('replaced')
    expect(time.now()).toBe(0)
  })

  it('works as text inside a probe', async () => {
    const { view } = book()
    const run = new Function(
      'view',
      `return (async () => { ${READER_REST} await rest(view); return true })()`
    )
    expect(await run(view)).toBe(true)
  })
})
