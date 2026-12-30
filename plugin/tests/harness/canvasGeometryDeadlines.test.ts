// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'
import { geometrySteps, waitForGeometry } from '../e2e/helpers/canvasGeometryProbe'

it('gives the group history steps their own deadlines and waits for each history change', () => {
  const source = readFileSync('tests/e2e/canvasGeometry.e2e.test.ts', 'utf8')
  const group = source.split('groups three touch-selected cards')[1].split('uses two fingers')[0]
  expect(group).not.toContain("'group scenario'")
  for (const step of ['agent continuation', 'ungroup', 'group drag'])
    for (const action of ['undo', 'redo'])
      expect(group).toContain(`await changeHistory('${action}', '${step}')`)
})

it.each([false, true])(
  'serializes cyclic readiness as a boolean (async: %s)',
  async (asyncValue) => {
    const editor: { input?: unknown } = {}
    editor.input = { editor }
    // Exercise the serialized helper and JSON boundary used by the renderer transport.
    const value = await new Function(
      'editor',
      `return (${waitForGeometry.toString()})(
    () => ${asyncValue ? 'Promise.resolve(editor)' : 'editor'},
    () => ({busy:false}), 'editor ready'
  )`
    )(editor)
    expect(JSON.stringify({ value })).toBe('{"value":true}')
  }
)

it('copies explicit coordinates without serializing their live owner', async () => {
  const point: number[] & { owner?: unknown } = [20, 40]
  point.owner = point
  const value = await waitForGeometry(
    () => ({ point }),
    () => ({}),
    'reachable control',
    100,
    50,
    (target) => target.point
  )
  expect(value).not.toBe(point)
  expect(JSON.stringify({ value })).toBe('{"value":[20,40]}')
})

it.each([
  { end: [10, 20], moves: 0 },
  { end: [30, 40], moves: 6 },
])('sends $moves move samples for a gesture ending at $end', async ({ end, moves }) => {
  const tree = ts.createSourceFile(
    'geometry',
    readFileSync('tests/e2e/canvasGeometry.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let initializer = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'input')
      initializer = node.initializer!.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const command = vi.fn(async () => {})
  const cdp = { isAttached: () => true }
  const run = (body: string) =>
    new Function('require', 'nativeInputCommand', `return(async()=>{${body}})()`)(
      () => ({ getCurrentWebContents: () => ({ debugger: cdp }) }),
      command
    )
  const code = ts.transpile(`const input=${initializer}`, { target: ts.ScriptTarget.ES2022 })
  const input = new Function('steps', 'onPhone', 'withNativeInput', 'run', `${code};return input`)(
    geometrySteps(() => ({}), vi.fn()),
    () => false,
    (action: () => unknown) => action(),
    run
  )
  await input([10, 20], end)
  const types = command.mock.calls.map(
    (call) => (call as unknown as [unknown, string, { type: string }])[2].type
  )
  expect(types).toEqual(['mousePressed', ...Array(moves).fill('mouseMoved'), 'mouseReleased'])
})

it('polls geometry readiness inside one renderer call', async () => {
  const tree = ts.createSourceFile(
    'geometry',
    readFileSync('tests/e2e/canvasGeometry.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let initializer = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'until')
      initializer = node.initializer!.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  let observations = 0
  const run = vi.fn((body: string) =>
    new Function('ready', 'geometryState', `return (async()=>{${body}})()`)(
      () => ++observations >= 3,
      () => ({ selection: [] })
    )
  )
  const code = ts.transpile(`const until=${initializer}`, { target: ts.ScriptTarget.ES2022 })
  const until = new Function('run', 'expect', 'waitForGeometry', 'steps', `${code};return until`)(
    run,
    expect,
    waitForGeometry,
    geometrySteps(() => ({}), vi.fn())
  )
  await until('ready()', 'group selection')
  expect(run).toHaveBeenCalledTimes(1)
})

it('names a stalled observation and reports the current canvas state', async () => {
  await expect(
    waitForGeometry(
      () => new Promise<never>(() => {}),
      () => ({ naming: 'frame', busy: true }),
      'frame name closed',
      10
    )
  ).rejects.toThrow('frame name closed; observed {"naming":"frame","busy":true}')
})

it('stops polling at the deadline and retains the last observation', async () => {
  const observe = vi.fn(() => false)
  await expect(
    waitForGeometry(observe, () => ({ selection: ['card'] }), 'group selection', 10)
  ).rejects.toThrow('last false')
  const calls = observe.mock.calls.length
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(observe).toHaveBeenCalledTimes(calls)
})

it('identifies a queued gesture and prevents its late acquisition from sending input', async () => {
  const steps = geometrySteps(() => ({ history: { undo: 2 } }), vi.fn())
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const send = vi.fn()
  const action = steps.within(
    'drag group frame',
    async () => {
      await gate
      steps.assertActive()
      send()
    },
    10
  )
  await expect(action).rejects.toThrow(
    'drag group frame; active drag group frame; observed {"history":{"undo":2}}'
  )
  release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(send).not.toHaveBeenCalled()
})
