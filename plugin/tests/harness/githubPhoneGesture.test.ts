import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

function gesture(failRelease = false) {
  const source = readFileSync(resolve(__dirname, '../e2e/githubPhone.e2e.test.ts'), 'utf8')
  const snippet = source.slice(
    source.indexOf('const longPress ='),
    source.indexOf("/** A phone's window")
  )
  const script = ts.transpile(snippet, { target: ts.ScriptTarget.ES2022 })
  const calls: string[] = []
  const debuggerApi = {
    isAttached: () => false,
    attach: () => calls.push('attach'),
    detach: () => calls.push('detach'),
    sendCommand: async (_method: string, params: { enabled: boolean }) => {
      calls.push(String(params.enabled))
    },
  }
  const owner = { debugger: debuggerApi }
  const evalLong = vi.fn(async (program: string) =>
    new Function('require', 'nativeInputCommand', 'setTimeout', 'observeMenu', 'return ' + program)(
      () => ({ getCurrentWebContents: () => owner }),
      async (api: unknown, _method: string, params: { type: string }, target: unknown) => {
        expect(api).toBe(debuggerApi)
        expect(target).toBe(owner)
        calls.push(params.type)
        if (failRelease && params.type === 'touchEnd') throw Error('sample release failure')
      },
      (callback: () => void) => callback(),
      async () => {
        expect(calls.at(-1)).toBe('touchStart')
        calls.push('observation')
        return 'observed'
      }
    )
  )
  const press = new Function('onPhone', 'evalLong', `${script}; return longPress`)(
    () => false,
    evalLong
  ) as (at: { x: number; y: number }, observe: string) => Promise<unknown>
  return { press, calls, evalLong }
}

it('dispatches and observes the desktop touch in one renderer evaluation', async () => {
  const probe = gesture()
  await expect(probe.press({ x: 10, y: 20 }, 'observeMenu()')).resolves.toBe('observed')
  expect(probe.evalLong).toHaveBeenCalledOnce()
  expect(probe.calls).toEqual([
    'attach',
    'true',
    'touchStart',
    'observation',
    'touchEnd',
    'false',
    'detach',
  ])
})

it('disables touch emulation and relinquishes ownership even when release fails', async () => {
  const probe = gesture(true)
  await expect(probe.press({ x: 10, y: 20 }, 'observeMenu()')).rejects.toThrow(
    'sample release failure'
  )
  expect(probe.calls.slice(-2)).toEqual(['false', 'detach'])
})
