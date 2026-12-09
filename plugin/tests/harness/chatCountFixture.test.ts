// @vitest-environment node
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import ts from 'typescript'

function fixtureRunner(evaluate: (script: string) => Promise<string>) {
  const text = readFileSync('tests/e2e/chatLinksBadge.e2e.test.ts', 'utf8')
  const source = ts.createSourceFile('probe.ts', text, ts.ScriptTarget.Latest, true)
  const fixture = source.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'withCountFixture'
  )
  expect(fixture, 'disk setup must run separately from the UI probe').toBeDefined()
  return new Function(
    'evalLong',
    'randomUUID',
    ts.transpile(fixture!.getText(source)) + '; return withCountFixture'
  )(evaluate, () => 'sample-run') as (
    probe: (folder: string) => Promise<unknown>
  ) => Promise<unknown>
}

it('prepares every real artifact in bounded jobs before measuring and removes the fixture', async () => {
  const files = new Set<string>()
  let removed = false
  const app = {
    vault: {
      createFolder: async () => undefined,
      create: async (path: string) => {
        files.add(path)
      },
      getAbstractFileByPath: () => ({}),
      delete: async () => {
        removed = true
      },
    },
  }
  const sizes: number[] = []
  const run = fixtureRunner(async (script) => {
    const before = files.size
    const result = await new Function('app', 'return ' + script)(app)
    sizes.push(files.size - before)
    return result
  })
  await run(async (folder) => {
    expect(files.size).toBe(999)
    expect(files.has(folder + '/sample-998.md')).toBe(true)
    expect(removed).toBe(false)
  })
  expect(Math.max(...sizes)).toBeLessThanOrEqual(25)
  expect(removed).toBe(true)
})

it('cleans up partial setup without running a UI probe', async () => {
  let calls = 0
  const scripts: string[] = []
  const run = fixtureRunner(async (script) => {
    scripts.push(script)
    if (++calls === 3) throw Error('sample disk failure')
    return 'ok'
  })
  let probed = false
  await expect(
    run(async () => {
      probed = true
    })
  ).rejects.toThrow('sample disk failure')
  expect(probed).toBe(false)
  expect(scripts.at(-1)).toContain('app.vault.delete(directory, true)')
})
