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

it('measures a drag only after queued native input owns the foreground', async () => {
  const source = readFileSync('tests/e2e/helpers/githubLive.ts', 'utf8')
  const start = source.indexOf('export async function realDrag(')
  const body = source.slice(start, source.indexOf('\n/**', start))
  const compiled = transformSync(body.replace('export ', ''), { loader: 'ts' }).code
  let held = false
  const commands: { type: string; x: number }[] = []
  const measure = vi.fn(async () => {
    expect(held).toBe(true)
    return { from: { x: 20, y: 30 }, to: { x: 80, y: 30 } }
  })
  const drag = new Function('withNativeInput', 'evalRaw', 'cdp', `${compiled};return realDrag`)(
    async (action: () => Promise<void>) => {
      held = true
      await action()
      held = false
    },
    () => {},
    async (_method: string, params: { type: string; x: number }) => commands.push(params)
  )
  await drag(measure)
  expect(measure).toHaveBeenCalledOnce()
  expect(commands[0]).toMatchObject({ type: 'mouseMoved', x: 20 })
  expect(commands.at(-1)).toMatchObject({ type: 'mouseReleased', x: 80 })
})
