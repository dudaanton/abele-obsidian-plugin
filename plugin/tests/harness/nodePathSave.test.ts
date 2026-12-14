import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import ts from 'typescript'

it.each([
  ['saved', true],
  ['draft', true],
  ['draft', false],
] as const)(
  'verifies saved bytes with status %s (matching remote bytes: %s)',
  async (status, matches) => {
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
      draft: { value: { text: 'old draft', baseText: 'old draft', status: 'dirty' } },
      draftDirty: { value: true },
      saving: { value: false },
      draftError: { value: undefined },
    }
    let ticks = 0
    let clicked = false
    let reads = 0
    const action = {
      classList: { contains: () => ticks >= 2 },
      getAttribute: () => null,
      click: () => {
        expect(model.draft.value.text).toBe(expected)
        expect(ticks).toBeGreaterThanOrEqual(2)
        clicked = true
        model.draft.value.status = status
        model.draft.value.baseText = expected
        model.draftDirty.value = false
      },
    }
    const leaf = {
      view: {
        getState: () => ({
          edit: true,
          path: 'sample.ts',
          target: { registrationId: 'sample-registration' },
        }),
        editing: { editor: { value: model } },
      },
      containerEl: { querySelector: () => action },
    }
    const visible = (selector: string) =>
      selector.includes('cm-content')
        ? { contentEditable: 'true' }
        : { textContent: clicked && status === 'saved' ? 'Saved · now' : 'Draft' }
    const until = async (predicate: () => unknown) => {
      for (let i = 0; i < 5; i++) {
        if (predicate()) return
        ticks++
        model.draftText.value = expected
        model.draft.value.text = expected
      }
      throw Error('Predicate did not settle')
    }
    const script = new Function('createFixtureTab', 'JSON', 'prelude', `return ${expression}`)(
      createFixtureTab,
      JSON,
      ''
    )
    const result = new Function('api', 'app', 'visible', 'until', `return ${script}`)(
      {
        NodePathService: {
          getInstance: () => ({
            model: () => ({
              port: {
                file: async () => {
                  reads++
                  expect(clicked).toBe(true)
                  return { text: matches ? expected : 'different remote bytes' }
                },
              },
            }),
          }),
        },
        codeView: () => ({
          state: { doc: { length: 9, toString: () => expected } },
          dispatch: () => {},
        }),
      },
      { workspace: { getLeavesOfType: () => [leaf] } },
      visible,
      until
    )
    if (matches) await result
    else await expect(result).rejects.toThrow('Saved node bytes do not match the edited text')
    expect(clicked).toBe(true)
    expect(reads).toBe(1)
  }
)
