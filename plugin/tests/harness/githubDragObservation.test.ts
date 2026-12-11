import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { expect, it, vi } from 'vitest'

it('retains the native lane through the observation after mouse release', async () => {
  const source = readFileSync('tests/e2e/helpers/githubLive.ts', 'utf8')
  const body = source.slice(
    source.indexOf('export async function realDrag('),
    source.indexOf('\n/**', source.indexOf('export async function realDrag('))
  )
  const compiled = transformSync(body.replace('export ', ''), { loader: 'ts' }).code
  let held = false
  const withNativeInput = async (action: () => Promise<void>) => {
    held = true
    try {
      await action()
    } finally {
      held = false
    }
  }
  const commands: string[] = []
  const cdp = async (_method: string, params: { type: string }) => {
    expect(held).toBe(true)
    commands.push(params.type)
  }
  const observe = vi.fn(async () => {
    expect(held).toBe(true)
    expect(commands.at(-1)).toBe('mouseReleased')
  })
  const drag = new Function('withNativeInput', 'evalRaw', 'cdp', `${compiled}; return realDrag`)(
    withNativeInput,
    () => {},
    cdp
  )
  await drag({ x: 10, y: 10 }, { x: 100, y: 10 }, observe)
  expect(observe).toHaveBeenCalledOnce()
  expect(held).toBe(false)
})
