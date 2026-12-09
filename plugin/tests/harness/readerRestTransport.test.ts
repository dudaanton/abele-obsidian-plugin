import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import ts from 'typescript'
import { expect, it } from 'vitest'

it.each(['bookEink', 'bookBookmarks', 'bookPdfScroll'])(
  '%s polls long probes and preserves errors with stack-only traces',
  async (name) => {
    const source = readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')
    const tree = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
    let body = ''
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'run')
        body = 'const ' + node.getText(tree)
      ts.forEachChild(node, visit)
    }
    visit(tree)
    expect(body).not.toBe('')
    const compiled = transformSync(body, { loader: 'ts', target: 'es2022' }).code
    const run = new Function('PRELUDE', 'evalAsync', 'evalLong', compiled + '; return run')(
      '',
      () => {
        throw Error('single renderer call expired')
      },
      async (code: string) => JSON.stringify(await new Function(`return ${code}`)())
    ) as (body: string) => Promise<unknown>
    expect(await run('return { pages: 3 }')).toEqual({ pages: 3 })
    expect(
      await run('const e = Error("sample readiness failure"); e.stack = "@"; throw e')
    ).toEqual({
      error: expect.stringContaining('sample readiness failure'),
    })
  }
)
