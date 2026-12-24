import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

/** The probe's own cleanup, run around a stand-in for the checks it makes on the form. */
function closing(checks: string) {
  const source = readFileSync('tests/e2e/debugLaunch.e2e.test.ts', 'utf8')
  const tree = ts.createSourceFile('debugLaunch.ts', source, ts.ScriptTarget.Latest, true)
  let template = ''
  const findTemplate = (node: ts.Node) => {
    if (
      ts.isTemplateExpression(node) &&
      node.getText(tree).includes("openDialog('debugger-launch')")
    )
      template = node.getText(tree)
    ts.forEachChild(node, findTemplate)
  }
  findTemplate(tree)
  expect(template).not.toBe('')
  const script: string = new Function('shots', 'device', `return ${template}`)('', 'desktop')
  const emitted = ts.createSourceFile('emitted.js', script, ts.ScriptTarget.Latest, true)
  let attempt: ts.TryStatement | undefined
  const findAttempt = (node: ts.Node) => {
    if (!attempt && ts.isTryStatement(node)) attempt = node
    ts.forEachChild(node, findAttempt)
  }
  findAttempt(emitted)
  const block = attempt!.tryBlock
  const cleanup = script.slice(block.end, attempt!.end)
  return (modal: { isConnected: boolean }) =>
    new Function(
      'modal',
      'until',
      `let failed = false; return (async () => { try { ${checks} } ${cleanup}; return 'closed' })()`
    )(modal, async (fn: () => boolean, what: string) => {
      if (!fn()) throw Error(what + ' did not happen')
    }) as Promise<string>
}

it('reports the failed check when the launch form also stays open', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(
      closing("throw Error('Missing startup stderr')")({ isConnected: true })
    ).rejects.toThrow('Missing startup stderr')
    expect(log).toHaveBeenCalled()
  } finally {
    log.mockRestore()
  }
})

it('fails passing checks when the launch form stays open', async () => {
  await expect(closing('')({ isConnected: true })).rejects.toThrow(
    'closing the launch form did not happen'
  )
})

it('passes once the launch form is gone', async () => {
  await expect(closing('')({ isConnected: false })).resolves.toBe('closed')
})
