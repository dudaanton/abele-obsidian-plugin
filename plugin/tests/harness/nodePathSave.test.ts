// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import ts from 'typescript'

it('waits for the edited draft before clicking an existing save action', async () => {
  const source = readFileSync('tests/e2e/nodePath.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('nodePath', source, ts.ScriptTarget.Latest, true)
  let expression = ''
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong') {
      const argument = node.arguments[0].getText(tree)
      if (argument.includes("return 'saved'")) expression = argument
    }
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(expression).not.toBe('')
  const expected = 'export const value = 4\n'
  const model = {
    draftText: { value: 'old draft' },
    draft: { value: { text: 'old draft', status: 'dirty' } },
    draftDirty: { value: true },
    saving: { value: false },
    draftError: { value: undefined },
  }
  let ticks = 0
  let clicked = false
  const action = {
    classList: { contains: () => ticks >= 2 },
    getAttribute: () => null,
    click: () => {
      expect(model.draft.value.text).toBe(expected)
      expect(ticks).toBeGreaterThanOrEqual(2)
      clicked = true
      model.draft.value.status = 'saved'
    },
  }
  const leaf = {
    view: { getState: () => ({ edit: true }), editing: { editor: { value: model } } },
    containerEl: { querySelector: () => action },
  }
  const visible = (selector: string) =>
    selector.includes('cm-content')
      ? { contentEditable: 'true' }
      : { textContent: clicked ? 'Saved · now' : 'Draft' }
  const until = async (predicate: () => unknown) => {
    for (let i = 0; i < 5; i++) {
      if (predicate()) return
      ticks++
      model.draftText.value = expected
      model.draft.value.text = expected
    }
    throw Error('Predicate did not settle')
  }
  const script = new Function('JSON', 'prelude', `return ${expression}`)(JSON, '')
  await new Function('api', 'app', 'visible', 'until', `return ${script}`)(
    {
      codeView: () => ({
        state: { doc: { length: 9, toString: () => expected } },
        dispatch: () => {},
      }),
    },
    { workspace: { getLeavesOfType: () => [leaf] } },
    visible,
    until
  )
  expect(clicked).toBe(true)
})
