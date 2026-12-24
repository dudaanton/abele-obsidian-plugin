import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { until, wait, WAIT_PRELUDE } from '../e2e/helpers/wait'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Runs a script to its end on the fake clock. */
async function finished<T>(run: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(30_000)
  return run
}

it('sees the reader taking over a PDF a moment after the built-in viewer opened it', async () => {
  let type = 'pdf'
  setTimeout(() => (type = 'abele-book'), 300)
  const code = probeSnippet(
    'bookPdf',
    "await until(() => leaf.getViewState().type === 'pdf')",
    '// On again'
  )
  const leaf = { getViewState: () => ({ type }) }
  expect(await finished(runProbe(`${code}; return offOpened`, { leaf, until, wait }))).toBe(
    'abele-book'
  )
})

it('hears a request the page makes a moment after its chapter is laid out', async () => {
  let ask: ((details: { url: string }, callback: () => void) => void) | null = null
  const session = {
    webRequest: {
      onBeforeRequest: (_: unknown, listener: typeof ask) => (ask = listener),
    },
  }
  const code = probeSnippet('bookStyles', 'const requestsTo = async', '`\n\n// Started in the page')
  const seen = finished(
    runProbe(
      `${WAIT_PRELUDE} ${code}; return requestsTo('outside.invalid', async () => { chapter() })`,
      {
        require: () => ({ getCurrentWebContents: () => ({ session }) }),
        chapter: () =>
          setTimeout(() => ask?.({ url: 'https://outside.invalid/a.png' }, () => {}), 400),
      }
    )
  )
  expect(await seen).toEqual(['https://outside.invalid/a.png'])
  expect(ask).toBeNull()
})

it.each([
  ['tapped', 'await wait(60)', '// A swipe to the left'],
  ['lifted', 'const during =', 'return { mobile'],
])('does not take a page that slides back for a turned one (%s)', async (name, from, to) => {
  let page = 2
  setTimeout(() => (page = 1), 150)
  const code = probeSnippet('bookEink', from, to)
  const turned = runProbe(`${code}; return ${name}`, {
    until,
    wait,
    touch: async () => {},
    R: () => ({ start: 0 }),
    start: 0,
    where: () => page,
    from: 1,
    view: {},
    rest: () => wait(300),
  })
  expect(await finished(turned)).toBe(false)
})

it('reads what the book shows once it has come to rest on the words opened', async () => {
  let selected = 'part two'
  setTimeout(() => (selected = ''), 150)
  const doc = { getSelection: () => selected }
  const view = {
    model: { chapter: 'Chapter 2, part two' },
    engine: { renderer: { getContents: () => [{ doc }] } },
  }
  const code = probeSnippet('bookAgent', 'const words = () =>', '      leaf.detach()')
  const out = runProbe<{ selected: string }>(`${code}; return out`, {
    until,
    view,
    answer: '',
    rest: () => wait(300),
    app: { workspace: { getLeavesOfType: () => [] } },
  })
  expect((await finished(out)).selected).toBe('')
})
