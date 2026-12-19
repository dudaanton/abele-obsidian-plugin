import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { transpileModule, ModuleKind } from 'typescript'
import { expect, it, vi } from 'vitest'

it('keeps emulation admission and restoration outside the chat assertion deadline', async () => {
  type Hook = () => Promise<void>
  const cases: { layout: string; body: Hook; prepare?: Hook; restore?: Hook }[] = []
  let layout = 'desktop'
  let prepare: Hook | undefined
  let restore: Hook | undefined
  const reload = vi.fn(async () => {})
  const register = (_name: string, body: (layout: string) => Promise<void>) => {
    const current = layout
    cases.push({ layout: current, body: () => body(current), prepare, restore })
  }
  const each = (values: string[]) => (_name: string, body: (layout: string) => void) => {
    for (layout of values) body(layout)
  }
  const source = readFileSync(resolve(__dirname, '../e2e/nodeChatAcceptance.e2e.test.ts'), 'utf8')
  const js = transpileModule(source, {
    compilerOptions: { module: ModuleKind.CommonJS },
  }).outputText
  new Function('require', 'exports', js)((name: string) => {
    if (name === 'vitest')
      return {
        expect,
        it: Object.assign(register, {
          each: (values: string[]) => (name: string, body: (layout: string) => Promise<void>) => {
            for (layout of values) register(name, body)
          },
        }),
        describe: { each },
        beforeAll: (fn: Hook) => {
          prepare = fn
        },
        afterAll: (fn: Hook) => {
          restore = fn
        },
      }
    return {
      targets: () => {},
      onPhone: () => false,
      shotDir: () => '/sample/shots',
      enterPhone: reload,
      reloadApp: reload,
      evalLong: async () =>
        JSON.stringify({
          emptyCorrect: true,
          modelPresent: true,
          collapsed: true,
          retained: true,
          ordered: true,
          stopped: true,
          failed: true,
          attach: true,
        }),
    }
  }, {})
  const mobile = cases.find((test) => test.layout === 'phone emulation')!
  await mobile.body()
  expect(reload).not.toHaveBeenCalled()
  expect(mobile.prepare).toBeTypeOf('function')
  expect(mobile.restore).toBeTypeOf('function')
  await mobile.prepare!()
  await mobile.restore!()
  expect(reload).toHaveBeenCalledTimes(2)
})
