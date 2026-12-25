import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import ts from 'typescript'
import { chatTreeSearchFixture } from '../e2e/helpers/chatTreeSearchFixture'
import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { modalMotion } from '../e2e/helpers/modalMotion'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'

it('sends syntactically valid JavaScript to the chat tree live host', () => {
  const text = readFileSync('tests/e2e/chatTree.e2e.test.ts', 'utf8')
  const source = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true)
  let initializer = ''
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'probe')
      initializer = node.initializer!.getText(source)
    ts.forEachChild(node, visit)
  }
  visit(source)
  expect(initializer).not.toBe('')
  const code = ts.transpile(`const probe = ${initializer}`)
  const probe = new Function(
    'createFixtureTab',
    'SHOTS',
    'randomUUID',
    'chatTreeSearchFixture',
    'modalDismiss',
    'modalMotion',
    `${code}; return probe`
  )(
    createFixtureTab,
    'synthetic-shots',
    randomUUID,
    chatTreeSearchFixture,
    modalDismiss,
    modalMotion
  ) as (label: string) => string
  expect(() => new Function(probe('desktop'))).not.toThrow()
})

it('waits for the closed discussion index before expanding its parent', async () => {
  const text = readFileSync('tests/e2e/chatTree.e2e.test.ts', 'utf8')
  const start = text.indexOf('    await service.closeTab(third)')
  const end = text.indexOf('    if (app.isMobile)', start)
  let refreshed = false
  const service = {
    closeTab: async () => undefined,
    switchTab: () => undefined,
    tree: {
      refresh: async () => {
        await Promise.resolve()
        refreshed = true
      },
    },
  }
  const parent = { getAttribute: () => 'true' }
  const document = {
    querySelector: (selector: string) => {
      if (selector === '.abele-chat-tree') return null
      if (!refreshed) throw Error('Closed discussion index is still pending')
      return parent
    },
  }
  await new Function(
    'service',
    'document',
    'current',
    'until',
    'third',
    'first',
    'archivedPath',
    'return (async () => {' + text.slice(start, end) + '})()'
  )(
    service,
    document,
    () => ({ click: () => undefined }),
    async (fn: () => unknown) => fn(),
    'sample-child',
    'sample-parent',
    'sample-child.abchat'
  )
  expect(refreshed).toBe(true)
})
