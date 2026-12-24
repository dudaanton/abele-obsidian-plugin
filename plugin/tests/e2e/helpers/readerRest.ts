/**
 * The open book at rest: its chapter in place, laid out for the last thing asked of it, and
 * nothing on the page moving any more. `status === 'ready'` says only that the book opened; the
 * page is laid out again after it, for its fonts, its panel closing and a change of settings.
 */
interface RestingView {
  model?: { status?: string }
  reading?: unknown
  layout?: { requested: number; completed: number; error: string | null }
  engine?: {
    lastLocation?: { cfi?: string } | null
    renderer?: {
      start?: number
      size?: number
      getContents(): {
        doc?: Document
        index?: number
        overlayer?: { element?: Element }
      }[]
    }
  }
}

export interface RestOptions {
  /** The chapter (or the PDF page) that has to be the one shown. */
  index?: number
  /** Anything more the step before should have brought about; asked for before the page is still. */
  until?: () => unknown
  label?: string
  ms?: number
}

/** Serialized into probes, or called with fakes. Throws with what was still wrong. */
export async function readerRest(
  view: () => RestingView | null | undefined,
  options: RestOptions = {},
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 50)),
  now: () => number = () => Date.now()
): Promise<void> {
  const deadline = now() + (options.ms ?? 15_000)
  let previous = ''
  let still = 0
  let waitingFor = 'the reader'
  const sample = (): string | null => {
    const v = view()
    if (v?.model?.status !== 'ready' || !v.reading) {
      waitingFor = 'the book to open; status ' + String(v?.model?.status)
      return null
    }
    const layout = v.layout
    if (layout?.error) throw new Error('the reader layout failed: ' + layout.error)
    if (layout && layout.completed !== layout.requested) {
      waitingFor = `layout ${layout.requested}, at ${layout.completed}`
      return null
    }
    const renderer = v.engine?.renderer
    const shown = renderer?.getContents() ?? []
    const page =
      options.index === undefined ? shown[0] : shown.find((c) => c.index === options.index)
    const doc = page?.doc
    if (!renderer || !doc?.defaultView) {
      waitingFor = 'chapter ' + String(options.index ?? 'any')
      return null
    }
    if (doc.readyState !== 'complete' || doc.fonts?.status === 'loading') {
      waitingFor = 'the chapter document and its fonts'
      return null
    }
    const frame = doc.defaultView.frameElement?.getBoundingClientRect()
    if (!frame?.width || !frame.height) {
      waitingFor = 'a chapter with a size'
      return null
    }
    if (options.until && !options.until()) {
      waitingFor = 'the outcome of the step'
      return null
    }
    waitingFor = 'the page to stay still'
    const boxes = Array.from(page?.overlayer?.element?.querySelectorAll('rect') ?? []).map((r) => {
      const box = r.getBoundingClientRect()
      return [box.left, box.top, box.width]
    })
    return JSON.stringify([
      renderer.start,
      renderer.size,
      v.engine?.lastLocation?.cfi,
      [frame.left, frame.top, frame.width, frame.height],
      boxes,
    ])
  }
  for (;;) {
    const current = sample()
    still = current !== null && current === previous ? still + 1 : 0
    previous = current ?? ''
    if (still >= 3) return
    if (now() >= deadline)
      throw new Error(`${options.label ?? 'The book page'} did not come to rest: ${waitingFor}`)
    await pause()
  }
}

/** `await rest(view, { index: 0 })` inside a probe. */
export const READER_REST = `const rest = (view, options) => (${readerRest.toString()})(() => view, options);`
