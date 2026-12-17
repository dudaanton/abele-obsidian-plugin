import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { transformSync } from 'esbuild'
import { expect, it, vi } from 'vitest'

it('waits for all paired heap samples and restores the bundle before returning the long job', async () => {
  const source = readFileSync('tests/e2e/diagramStartup.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true)
  let declaration = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'result')
      declaration = 'const ' + node.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(declaration).not.toBe('')
  const compiled = transformSync(declaration, { loader: 'ts', target: 'es2022' }).code
  let clock = 0
  let bundle = 'original'
  let collecting = 0
  let attached = false
  const cdp = {
    isAttached: () => attached,
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn(async (command: string) => {
      await Promise.resolve()
      if (command === 'HeapProfiler.collectGarbage') collecting++
      return { usedSize: 1024 }
    }),
  }
  const app = {
    workspace: { getLayout: () => ({}), changeLayout: vi.fn(async () => {}) },
    vault: { adapter: { getBasePath: () => '/sample' } },
    plugins: {
      manifests: { abele: { dir: 'plugin' } },
      plugins: { abele: {} },
      disablePlugin: vi.fn(async () => {}),
      enablePlugin: vi.fn(async () => {}),
    },
  }
  const requireFake = (name: string) => {
    if (name === 'fs')
      return {
        readFileSync: (path: string) => (path.endsWith('main.js') ? bundle : 'variant'),
        writeFileSync: (_path: string, value: string) => {
          bundle = value
        },
      }
    if (name === 'path') return { join: (...parts: string[]) => parts.join('/') }
    if (name === '@electron/remote') return { getCurrentWebContents: () => ({ debugger: cdp }) }
    throw Error('Unexpected module ' + name)
  }
  const evalLong = vi.fn(async (code: string) =>
    new Function('require', 'app', 'performance', 'setTimeout', 'return ' + code)(
      requireFake,
      app,
      {
        now: () => ++clock,
        getEntriesByName: () => [{ startTime: clock }],
      },
      (callback: () => void, ms: number) => {
        clock += ms
        queueMicrotask(callback)
      }
    )
  )
  const run = new Function(
    'variants',
    'evalLong',
    'evalAsync',
    'return (async () => {' + compiled + '; return result })()'
  )
  const result = await run({ 'with-pele': 'with', 'without-pele': 'without' }, evalLong, () => {
    throw Error('Renderer stage eval timed out after 43465 ms')
  })
  expect(result.samples).toHaveLength(10)
  expect(collecting).toBe(20)
  expect(result.samples.every((sample: { heapBytes: number }) => sample.heapBytes === 1024)).toBe(
    true
  )
  expect(bundle).toBe('original')
  expect(app.plugins.enablePlugin).toHaveBeenCalledTimes(11)
  expect(app.workspace.changeLayout).toHaveBeenCalledTimes(2)
  expect(cdp.detach).toHaveBeenCalledOnce()
})
