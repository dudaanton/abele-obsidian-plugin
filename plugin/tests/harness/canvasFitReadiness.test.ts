// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it.each([
  'canvasConnections',
  'canvasGeometry',
  'canvasInk',
  'canvasAcceptance',
  'canvasFastActions',
])('%s waits for the fitted camera before resolving gesture coordinates', async (name) => {
  const source = readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
  let initializer = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'fit')
      initializer = node.initializer!.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(initializer).not.toBe('')
  const viewer = {
    animation: 1,
    pendingFocus: null,
    fitted: true,
    stage: { clientWidth: 800, clientHeight: 600 },
    camera: { x: 0, y: 0, zoom: 1 },
  }
  let frames = 0
  const frame = (callback: () => void) =>
    queueMicrotask(() => {
      if (++frames <= 3) viewer.camera.zoom += 0.1
      else viewer.animation = 0
      callback()
    })
  const run = async (body: string) => {
    await new Promise<void>((resolve) => frame(resolve))
    return new Function('view', 'requestAnimationFrame', `return (async()=>{${body}})()`)(
      () => ({ viewer }),
      frame
    )
  }
  const until = async (expression: string) => {
    await expect.poll(() => run(`return !!(await (${expression}))`)).toBe(true)
  }
  // On a device this wait blocks the caller; here it is collected and awaited after it.
  let waiting: Promise<void> = Promise.resolve()
  const pageWait = (probe: string) => {
    waiting = expect.poll(async () => !!(await run(probe))).toBe(true)
  }
  const code = ts.transpile(`const fit = ${initializer}`, { target: ts.ScriptTarget.ES2022 })
  const fit = new Function(
    'click',
    'run',
    'until',
    'pageWait',
    'expect',
    'setTimeout',
    'steps',
    `${code};return fit`
  )(vi.fn(), run, until, pageWait, expect, (callback: () => void) => callback(), {
    within: (_label: string, action: () => unknown) => action(),
  })
  // Elapsed wall time cannot prove readiness: a loaded renderer may not have painted yet.
  await fit()
  await waiting
  expect(viewer.animation).toBe(0)
  expect(frames).toBeGreaterThanOrEqual(5)
})
