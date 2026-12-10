import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import ts from 'typescript'
import { expect, it } from 'vitest'

it.each(['bookSelecting', 'bookPdfInk', 'bookZen', 'pictureCrop', 'bookPdfZoom', 'drawingEmbed'])(
  '%s lets a long probe finish beyond a single renderer call',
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
        throw Error('Renderer stage eval timed out after 43466 ms')
      },
      async (code: string) => JSON.stringify(await new Function(`return ${code}`)())
    ) as (body: string) => Promise<{ strokes: number; error?: string }>
    expect(await run('return { strokes: 3 }')).toEqual({ strokes: 3 })
    expect(await run('throw Error("sample failure")')).toEqual({
      error: expect.stringContaining('sample failure'),
    })
    expect(
      await run('const error = Error("sample readiness timeout"); error.stack = "@"; throw error')
    ).toEqual({
      error: expect.stringContaining('sample readiness timeout'),
    })
  }
)
