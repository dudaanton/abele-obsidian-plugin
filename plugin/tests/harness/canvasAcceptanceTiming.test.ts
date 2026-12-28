import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it('records the active Canvas acceptance step when the export menu does not open', async () => {
  const script = readFileSync('tests/e2e/canvasAcceptance.e2e.test.ts', 'utf8')
  const exportStep = script.match(
    /step\(.open export menu.\)\s+const choosePng = await openMenu\([^\n]+/
  )
  const timer = script.match(/const timeSteps = [\s\S]+?\n {4}return step\n {2}}/)
  expect(exportStep).not.toBeNull()
  expect(timer).not.toBeNull()

  let now = 0
  let reportFailure: (() => void) | undefined
  const info = vi.fn()
  const openMenu = vi.fn(async () => {
    now = 750
    throw new Error('Menu did not appear')
  })
  const execute = new Function(
    'performance',
    'console',
    'onTestFailed',
    'run',
    'shot',
    'openMenu',
    ts.transpile(
      `${timer![0]}
      const step = timeSteps('play walkthrough')
      return (async () => { ${exportStep![0]} })()`,
      { target: ts.ScriptTarget.ESNext }
    )
  )
  await expect(
    execute(
      { now: () => now },
      { info },
      (report: () => void) => {
        reportFailure = report
      },
      () => ({}),
      () => {},
      openMenu
    )
  ).rejects.toThrow('Menu did not appear')
  expect(openMenu).toHaveBeenCalledWith('Export whole canvas as PNG')
  expect(reportFailure).toBeTypeOf('function')
  reportFailure!()
  expect(info).toHaveBeenCalledWith('Canvas acceptance: open export menu stopped at 750 ms')
})
