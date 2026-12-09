// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it('closes owned script leaves and saves their removal even when rendering failed', async () => {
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
