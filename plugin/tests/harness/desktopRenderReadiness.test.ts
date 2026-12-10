import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

const source = (name: string) =>
  readFileSync(resolve(__dirname, `../e2e/${name}.e2e.test.ts`), 'utf8')
afterEach(() => vi.useRealTimers())

it('keeps the lazy diagram visible while earlier content changes layout', async () => {
  const text = source('agentComponents')
  const body = text.slice(text.indexOf('  const diagramDrawn ='), text.indexOf('  const png ='))
  let reveals = 0
  const reveal = () => {
    reveals++
  }
  const until = async (fn: () => boolean) => {
    for (let i = 0; i < 10; i++) if (fn()) return true
    return false
  }
  const run = new Function('reveal', 'until', 'drawn', 'step', `${body}; return diagramDrawn`)(
    reveal,
    until,
    () => ({ diagram: reveals >= 2 ? 1 : 0 }),
    () => {}
  )
  const iterator = run({ querySelector: () => ({}) })
  await expect(iterator.next()).resolves.toEqual({
    done: false,
    value: 'diagram pointer admission',
  })
})

it('observes web-link delivery before scrolling to the next touch target', async () => {
  vi.useFakeTimers()
  const text = source('agentViews')
  const body = text.slice(
    text.indexOf('          await tap(web)'),
    text.indexOf('          compare.click()')
  )
  const opened: string[] = []
  let interrupted = false
  const tap = async (target: string) => {
    if (target === 'web') setTimeout(() => opened.push('web'), 300)
    else interrupted = opened.length === 0
  }
  const until = async (fn: () => boolean) => {
    while (!fn()) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const pending = new Function(
    'tap',
    'web',
    'compare',
    'opened',
    'until',
    `return (async () => { ${body} })()`
  )(tap, 'web', 'compare', opened, until)
  await vi.runAllTimersAsync()
  await pending
  expect(interrupted).toBe(false)
})
