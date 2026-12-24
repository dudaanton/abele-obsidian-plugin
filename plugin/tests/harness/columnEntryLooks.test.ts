import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { until, wait } from '../e2e/helpers/wait'
import { runProbe } from '../helpers/probeSnippet'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

/** Every script that enters the columns with a click and then reads what is selected. */
const entries = ['columns', 'columnSafety'].flatMap((name) => {
  const source = readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')
  const scripts = source.matchAll(
    /`(\s*await until\(\(\)=>!root\(\)\.querySelector\('\.abele-columns'\),5000\);[^`]*selected:[^`]*)`/g
  )
  return [...scripts].map(([, code], i) => ({ name: `${name} ${i + 1}`, code }))
})

it('finds the scripts it is about', () => expect(entries).toHaveLength(6))

it.each(entries)('sees words selected just after the columns opened: $name', async ({ code }) => {
  let selection = ''
  setTimeout(() => (selection = 'the whole frame'), 200)
  const view = {
    editor: {
      getCursor: () => ({ line: 0, ch: 0 }),
      getLine: () => '',
      getValue: () => '',
      getSelection: () => selection,
      cm: { hasFocus: true },
    },
  }
  const root = () => ({ querySelector: () => null, textContent: '' })
  const result = runProbe<{ selected: number }>(code, { until, wait, view, root })
  await vi.advanceTimersByTimeAsync(5000)
  expect((await result).selected).toBe('the whole frame'.length)
})
