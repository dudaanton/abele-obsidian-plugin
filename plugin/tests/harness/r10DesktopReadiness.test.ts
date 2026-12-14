// @vitest-environment node
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

const source = (name: string) => readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')

it('runs the drawing probe as a polled job so input queue time is not a synchronous eval deadline', async () => {
  const text = source('drawFromView')
  const tree = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true)
  const declaration = tree.statements.find(
    (node) =>
      ts.isVariableStatement(node) &&
      node.declarationList.declarations[0].name.getText(tree) === 'run'
  )!
  const compiled = transformSync(declaration.getText(tree), { loader: 'ts' }).code
  let finish!: (value: string) => void
  const evalLong = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve
      })
  )
  const evalAsync = vi.fn(() => {
    throw new Error('synchronous renderer call includes input queue wait')
  })
  const run = new Function('evalLong', 'evalAsync', 'PRELUDE', `${compiled}; return run`)(
    evalLong,
    evalAsync,
    ''
  )
  const pending = run('return { pen: true }')
  expect(evalLong).toHaveBeenCalledOnce()
  // The host remains free to poll/cancel while the renderer waits for native admission.
  finish('{"pen":true}')
  await expect(pending).resolves.toEqual({ pen: true })
  expect(evalAsync).not.toHaveBeenCalled()
})

it('keeps map reload admission outside the pin assertion budget and supplies an offline style', async () => {
  const text = transformSync(source('mapPinKinds'), { loader: 'ts', format: 'cjs' }).code.replace(
    /^var import_.* = require\(.*\);$/gm,
    ''
  )
  const setups: (() => Promise<void>)[] = []
  const cases: (() => Promise<void>)[] = []
  const register = {
    each: (values: boolean[][]) => (_name: string, callback: (...args: boolean[]) => void) =>
      callback(...values[0]),
  }
  const reload = vi.fn(async () => {})
  const evaluate = vi.fn(async (script: string) => {
    let style: string | undefined
    const root = { style: {}, remove: vi.fn() }
    const stopped = Error('captured map configuration')
    const execute = new Function('document', 'window', `return ${script}`)
    await expect(
      execute(
        { createElement: () => root, body: { appendChild: vi.fn(), toggleClass: vi.fn() } },
        {
          __abeleTest: {
            renderMap: (_root: unknown, config: { style?: string }) => {
              style = config.style
              throw stopped
            },
          },
        }
      )
    ).rejects.toBe(stopped)
    expect(style).toMatch(/^data:application\/json,/)
    const parsed = JSON.parse(decodeURIComponent(style!.split(',').slice(1).join(',')))
    expect(parsed.version).toBe(8)
    expect(JSON.stringify(parsed)).not.toMatch(/https?:\/\/(?!example\.test)/)
    expect(parsed.layers.length).toBeGreaterThan(0)
    return JSON.stringify({ pins: 8, badges: 6, glyphs: 3, widths: [24, 24, 24, 24, 24, 24] })
  })
  new Function('import_vitest', 'import_obsidianCli', 'import_shots', text)(
    {
      describe: register,
      beforeAll: (fn: () => Promise<void>) => setups.push(fn),
      afterAll: () => {},
      it: Object.assign((_name: string, fn: () => Promise<void>) => cases.push(fn), {
        each: () => (_name: string, fn: (...args: boolean[]) => Promise<void>) =>
          cases.push(() => fn(false, false)),
      }),
      expect,
    },
    {
      evalJson: () => ({ size: [1000, 800], mobile: false, dark: false }),
      evalRaw: () => {},
      reloadApp: reload,
      evalLong: evaluate,
    },
    { shotDir: () => '' }
  )
  expect(setups).toHaveLength(1)
  await setups[0]()
  expect(reload).toHaveBeenCalledOnce()
  reload.mockClear()
  await cases[0]()
  expect(reload).not.toHaveBeenCalled()
  expect(evaluate).toHaveBeenCalledOnce()
})
