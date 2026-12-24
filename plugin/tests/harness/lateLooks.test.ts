import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { wait } from '../e2e/helpers/wait'
import { probeSnippet, runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Runs a script to its end on the fake clock; a failure is its result. */
async function finished(run: Promise<unknown>): Promise<unknown> {
  const done = run.catch((error: unknown) => String(error))
  await vi.advanceTimersByTimeAsync(30_000)
  return done
}

/** The polls the property and footer files declare for themselves. */
const until = async (fn: () => unknown, ms = 5000) => {
  for (let at = 0; at < ms; at += 100) {
    const value = fn()
    if (value) return value
    await wait(100)
  }
  return null
}

it('sees a removed card that comes back a moment later', async () => {
  let names = ['paper.pdf']
  setTimeout(() => (names = ['poster.png', 'paper.pdf']), 300)
  const code = probeSnippet(
    'propertyWidgets',
    "await until(() => names('files').length === 1)",
    'return { types, file'
  )
  const seen = runProbe(`${code}; return names('files')`, {
    until,
    wait,
    names: () => names,
  })
  expect(await finished(seen)).toEqual(['poster.png', 'paper.pdf'])
})

it('sees a list the same key opens and folds again', async () => {
  const heading = { open: 'false', getAttribute: () => heading.open }
  const report = { keyboard: [] as string[] }
  const key = (_: unknown, pressed: string) => {
    if (pressed !== 'Enter') return
    heading.open = 'true'
    setTimeout(() => (heading.open = 'false'), 200)
  }
  const code = probeSnippet('footerFold', "key(headingFor(firstTitle), 'Enter')", '  } catch (e)')
  await finished(
    runProbe(code, { until, wait, key, report, headingFor: () => heading, firstTitle: 'Sample' })
  )
  expect(report.keyboard[0]).toBe('false')
})
