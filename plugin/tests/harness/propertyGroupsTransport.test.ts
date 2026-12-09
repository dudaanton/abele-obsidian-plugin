import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it('allows native input admission to outlast a single renderer evaluation without replaying the scenario', async () => {
  vi.useFakeTimers()
  try {
    const source = readFileSync('tests/e2e/propertyGroups.e2e.test.ts', 'utf8')
    const start = source.indexOf('const run = ')
    const end = source.indexOf('\ninterface Saved', start)
    const code = ts.transpileModule(source.slice(start, end), {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText
    const short = vi.fn(() => {
      throw Error('renderer evaluation expired during input admission')
    })
    const long = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 45000))
      return JSON.stringify({ offered: ['Sample group'] })
    })
    const run = new Function('evalAsync', 'evalLong', 'PRELUDE', code + '; return run')(
      short,
      long,
      ''
    )
    const result = Promise.resolve().then(() => run('return { offered: [] }'))
    const assertion = expect(result).resolves.toEqual({ offered: ['Sample group'] })
    // Handle a rejected assertion immediately when this regression is run against the old transport.
    const checked = assertion.then(
      () => undefined,
      (error) => error
    )
    await vi.advanceTimersByTimeAsync(46000)
    expect(await checked).toBeUndefined()
    expect(long).toHaveBeenCalledOnce()
    expect(short).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})
