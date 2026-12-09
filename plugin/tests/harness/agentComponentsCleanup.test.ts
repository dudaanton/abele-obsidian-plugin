// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

function emittedProbe() {
  const source = readFileSync('tests/e2e/agentComponents.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('probe.ts', source, ts.ScriptTarget.Latest, true)
  let template = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'probe')
      template = (node.initializer as ts.ArrowFunction).body.getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const script = new Function(
    'SCRIPT_FIXTURE',
    'SHOTS',
    'DIR',
    'CHAT',
    'SCRIPT_NAME',
    'REPLY',
    'SCRIPT',
    'label',
    `return ${template}`
  )('', '', '', '', '', '', '', 'sample')
  expect(() => new Function(script)).not.toThrow()
  const emitted = ts.createSourceFile('emitted.js', script, ts.ScriptTarget.Latest, true)
  return emitted
}

function runner(scope: Record<string, unknown>) {
  const source = readFileSync('tests/e2e/agentComponents.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('runner.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = tree.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'runProbe'
  )!
  const code = ts.transpileModule(declaration.getText(tree), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  return new Function(...Object.keys(scope), `${code}; return runProbe`)(...Object.values(scope))
}

it('keeps queue admission outside the unchanged total renderer-work budget', async () => {
  let now = 0,
    resumes = 0,
    admitted = false
  const report = { error: '' }
  const evalRaw = vi.fn()
  const evalLong = vi.fn(async (code: string, timeoutMs: number) => {
    expect(timeoutMs).toBeGreaterThan(0)
    now += 10
    if (code.includes('nativeInputCommand')) {
      expect(admitted).toBe(true)
      return 'pointer parked'
    }
    return JSON.stringify(
      ++resumes === 1
        ? { done: false, value: 'diagram pointer admission' }
        : { done: true, value: JSON.stringify(report) }
    )
  })
  const run = runner({
    Date: { now: () => now },
    evalRaw,
    evalLong,
    probe: () => 'null',
    withNativeInput: async (action: () => Promise<unknown>) => {
      now += 111100
      admitted = true
      try {
        return await action()
      } finally {
        admitted = false
      }
    },
  })
  expect(await run('desktop', 120000)).toEqual(report)
  expect(evalLong.mock.calls.map((call) => call[1])).toEqual([120000, 5000, 119980])
  expect(evalRaw.mock.calls.at(-1)?.[0]).toContain('delete window.__agentComponentsProbe')
})

it('includes the active renderer phase when an operation does not finish', async () => {
  const run = runner({
    Date,
    evalRaw: vi.fn(),
    probe: () => 'null',
    evalLong: async () => {
      throw Error('the script did not finish in 120000 ms')
    },
    evalJson: () => 'snapshot script fixture',
  })
  await expect(run('desktop', 120000)).rejects.toThrow(
    'desktop at snapshot script fixture: Error: the script did not finish in 120000 ms'
  )
})

it('yields native pointer admission to the runner before waiting for unhovered geometry', async () => {
  const emitted = emittedProbe()
  let code = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(emitted) === 'diagramDrawn')
      code = node.initializer!.getText(emitted)
    ts.forEachChild(node, visit)
  }
  visit(emitted)
  const nativeInputCommand = vi.fn(() => new Promise(() => {}))
  const scope = {
    step: vi.fn(),
    reveal: vi.fn(),
    until: async (fn: () => boolean) => fn(),
    drawn: () => ({ diagram: 1 }),
    document: { activeElement: { blur: vi.fn() } },
    nativeInputCommand,
    win: { webContents: { debugger: {} } },
  }
  const diagram = new Function(...Object.keys(scope), `return ${code}`)(...Object.values(scope))
  const iterator = diagram({ querySelector: () => null })
  expect(typeof iterator.next).toBe('function')
  expect(await iterator.next()).toEqual({ done: false, value: 'diagram pointer admission' })
  expect(nativeInputCommand).not.toHaveBeenCalled()
  expect(await iterator.next()).toEqual({ done: true, value: undefined })
})

it('closes owned script leaves and saves their removal even when rendering failed', async () => {
  const emitted = emittedProbe()
  let cleanup = ''
  const findCleanup = (node: ts.Node) => {
    // The outer finally restores fetch; inner catches handle independent cleanup failures.
    if (
      ts.isTryStatement(node) &&
      node.finallyBlock?.getText(emitted).includes('window.fetch = realFetch')
    )
      cleanup = node.finallyBlock.getText(emitted)
    ts.forEachChild(node, findCleanup)
  }
  findCleanup(emitted)
  expect(cleanup).not.toBe('')
  const existing = { detach: vi.fn() },
    owned = { detach: vi.fn() }
  const save = vi.fn()
  const scope = {
    step: vi.fn(),
    window: {},
    realFetch: vi.fn(),
    session: null,
    chats: {},
    get: () => null,
    CHAT: '',
    DIR: '',
    createdDirs: [],
    report: { error: 'render failed' },
    restoreScriptFixture: vi.fn(),
    scriptSnapshot: {},
    sidebarSize: 420,
    scriptLeaves: new Set([existing]),
    app: {
      isMobile: true,
      workspace: { getLeavesOfType: () => [existing, owned], requestSaveLayout: { run: save } },
    },
  }
  await new Function(...Object.keys(scope), `return (async () => ${cleanup})()`)(
    ...Object.values(scope)
  )
  expect(owned.detach).toHaveBeenCalledOnce()
  expect(existing.detach).not.toHaveBeenCalled()
  expect(save).toHaveBeenCalledOnce()
  expect(scope.report.error).toBe('render failed')
})
