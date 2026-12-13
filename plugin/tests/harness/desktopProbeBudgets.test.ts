import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

it('gives synchronous native input the explicit renderer call budget', () => {
  const source = readFileSync('tests/e2e/helpers/obsidianCli.ts', 'utf8')
  const tree = ts.createSourceFile('cli.ts', source, ts.ScriptTarget.Latest, true)
  const body = tree.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'evalRawFramed'
  )!
  const compiled = transformSync(body.getText(tree), { loader: 'ts' }).code
  const stopped = Error('captured admission budget')
  const nativeInputSource = vi.fn(() => {
    throw stopped
  })
  const evaluate = new Function('nativeInputSource', compiled + '; return evalRawFramed')(
    nativeInputSource
  )
  expect(() => evaluate('sample', 120_000, false)).toThrow(stopped)
  expect(nativeInputSource).toHaveBeenCalledWith('sample', undefined, undefined, false, 120_000)
})

it('observes fullscreen idle hiding rather than sampling a timer boundary', async () => {
  const source = readFileSync('tests/e2e/slidesFullscreen.e2e.test.ts', 'utf8')
  const observation =
    source.match(/await wait\(2800\);r.hiddenAfterIdle=hidden\(\)/)?.[0] ??
    source.match(/r.hiddenAfterIdle=await until\(hidden\)/)?.[0]
  expect(observation).toBeDefined()
  const hidden = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  const until = async (condition: () => boolean) => {
    for (let i = 0; i < 10; i++) if (condition()) return true
    return false
  }
  const result = await new Function(
    'wait',
    'hidden',
    'until',
    `return (async()=>{const r={};${observation};return r.hiddenAfterIdle})()`
  )(async () => {}, hidden, until)
  expect(result).toBe(true)
})
