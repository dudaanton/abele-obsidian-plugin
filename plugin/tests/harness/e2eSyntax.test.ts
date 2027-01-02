// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import ts from 'typescript'

// The e2e tier is compiled only when a live batch starts, so a broken file used to surface
// first in a release run. Grammar errors (await outside async included) are caught here.
const files = readdirSync('tests/e2e', { recursive: true })
  .filter((file): file is string => typeof file === 'string' && file.endsWith('.ts'))
  .map((file) => 'tests/e2e/' + file)
  .sort()

const groups = Array.from({ length: Math.ceil(files.length / 24) }, (_, index) =>
  files.slice(index * 24, (index + 1) * 24)
)

it('finds e2e files for grammar checking', () => {
  expect(files.length).toBeGreaterThan(0)
})

it.each(groups.map((group) => ({ first: group[0], group })))(
  'checks e2e grammar starting at $first',
  ({ group }) => {
    const compiler = ts.createProgram(group, {
      noLib: true,
      noResolve: true,
      types: [],
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    })
    const errors = group.flatMap((file) => {
      const source = compiler.getSourceFile(file)!
      return [
        ...compiler.getSyntacticDiagnostics(source),
        ...compiler.getSemanticDiagnostics(source),
      ]
        .filter((d) => d.category === ts.DiagnosticCategory.Error && d.code < 2000)
        .map((d) => {
          const { line } = source.getLineAndCharacterOfPosition(d.start ?? 0)
          return `${file}:${line + 1} TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
        })
    })
    expect(errors).toEqual([])
  },
  60_000
)

it('drives listener approval through the visible chat and real model loop', () => {
  const source = readFileSync('tests/e2e/helpers/listenerFixture.ts', 'utf8')
  expect(source).not.toMatch(/runAgentLoop\s*=|pendingToolCalls\.value\s*=|approved:\s*true/)
  expect(source).toContain('session.sendMessage(')
  expect(source).toContain('button.click()')
})

it('parses the browser script for agent-requested compaction', () => {
  const file = 'tests/e2e/chatAgentCompaction.e2e.test.ts'
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022)
  const scenario = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => [...statement.declarationList.declarations])
    .find((declaration) => declaration.name.getText(source) === 'scenario')?.initializer
  expect(scenario && ts.isNoSubstitutionTemplateLiteral(scenario)).toBe(true)
  expect(() => new Function((scenario as ts.NoSubstitutionTemplateLiteral).text)).not.toThrow()
})
