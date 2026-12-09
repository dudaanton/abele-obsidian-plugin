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
  let held = false
  const calls: string[] = []
  const withNativeInput = vi.fn(async (run: () => Promise<unknown>) => {
    held = true
    try {
      return await run()
    } finally {
      held = false
    }
  })
  const cdp = (_method: string, params: { type?: string; enabled?: boolean }) => {
    expect(held, 'touch commands must own the native input lease').toBe(true)
    calls.push(params.type ?? String(params.enabled))
    if (failRelease && params.type === 'touchEnd') throw Error('sample release failure')
  }
  const press = new Function(
    'onPhone',
    'cdp',
    'pause',
    'withNativeInput',
    `${script}; return longPress`
  )(
    () => false,
    cdp,
    async () => {},
    withNativeInput
  ) as (at: { x: number; y: number }, during: () => unknown) => Promise<unknown>
  return { press, calls, withNativeInput, held: () => held }
}

it('owns the full desktop touch gesture and awaits its observation before releasing', async () => {
  const probe = gesture()
  await expect(
    probe.press({ x: 10, y: 20 }, async () => {
      expect(probe.held()).toBe(true)
      await Promise.resolve()
      expect(probe.calls).not.toContain('touchEnd')
      return 'observed'
    })
  ).resolves.toBe('observed')
  expect(probe.withNativeInput).toHaveBeenCalledOnce()
  expect(probe.calls).toEqual(['true', 'touchStart', 'touchEnd', 'false'])
  expect(probe.held()).toBe(false)
})

it('disables touch emulation and relinquishes ownership even when release fails', async () => {
  const probe = gesture(true)
  await expect(probe.press({ x: 10, y: 20 }, () => 'observed')).rejects.toThrow(
    'sample release failure'
  )
  expect(probe.calls.at(-1)).toBe('false')
  expect(probe.held()).toBe(false)
})
