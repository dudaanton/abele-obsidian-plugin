// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import ts from 'typescript'

const root = join(import.meta.dirname, '../..')
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : /\.(?:[cm]?[jt]sx?|vue)$/.test(path) ? [path] : []
  })
}

it('creates sibling leaves only through the empty-workspace safe helpers', () => {
  const failures = [...files(join(root, 'src')), ...files(join(root, 'tests/e2e'))]
    .filter(
      (path) => !/\/helpers\/(?:phoneFixtureWorkspace|workspaceTab|workspacePane)\.ts$/.test(path)
    )
    .flatMap((path) => {
      const source = readFileSync(path, 'utf8').replace(/^[\t ]*\/\/[^\r\n]*$/gm, '')
      return [...source.matchAll(/\.\s*getLeaf\s*(?:\?\.)?\s*\((?!\s*(?:false\b|\)))/g)].map(
        (match) => `${relative(root, path)}:${source.slice(0, match.index).split('\n').length}`
      )
    })
  expect(failures).toEqual([])
})

it('requires block bodies for callbacks passed directly to workspace iterators', () => {
  const methods = new Set(['iterateAllLeaves', 'iterateRootLeaves', 'iterateCodeMirrors'])
  const failures: string[] = []
  for (const path of files(join(root, 'src'))) {
    const source = readFileSync(path, 'utf8')
    if (![...methods].some((method) => source.includes(method))) continue
    const scripts = path.endsWith('.vue')
      ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1])
      : [source]
    for (const script of scripts) {
      const file = ts.createSourceFile(
        path.endsWith('.vue') ? path + '.ts' : path,
        script,
        ts.ScriptTarget.Latest
      )
      const check = (node: ts.Node): void => {
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          methods.has(node.expression.name.text)
        ) {
          let callback = node.arguments[0]
          while (callback && ts.isParenthesizedExpression(callback)) callback = callback.expression
          if (callback && ts.isArrowFunction(callback) && !ts.isBlock(callback.body))
            failures.push(`${relative(root, path)}: ${node.getText(file)}`)
        }
        ts.forEachChild(node, check)
      }
      check(file)
    }
  }
  expect(failures).toEqual([])
})
