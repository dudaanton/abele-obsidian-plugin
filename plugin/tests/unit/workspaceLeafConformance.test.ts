// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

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
