import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { NodePathHistoryModel } from '@/node/NodePathHistoryModel'
import { NodePathModel, type PathTarget, type NodePathPort } from '@/node/NodePathModel'

const source = readFileSync('tests/e2e/nodePathPerformance.e2e.test.ts', 'utf8')
const tree = ts.createSourceFile('probe', source, ts.ScriptTarget.Latest, true)
let commitProbe = ''
const declarations: Record<string, string> = {}
const visit = (node: ts.Node) => {
  if (
    ts.isVariableDeclaration(node) &&
    ['prelude', 'holdTree', 'releaseTree'].includes(node.name.getText(tree))
  )
    declarations[node.name.getText(tree)] = node.initializer!.getText(tree)
  if (ts.isCallExpression(node) && node.expression.getText(tree) === 'evalLong') {
    const expression = node.arguments[0]?.getText(tree) ?? ''
    if (expression.includes('Commit row missing')) commitProbe = expression
  }
  ts.forEachChild(node, visit)
}
visit(tree)

const until = async (predicate: () => unknown) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await Promise.resolve()
  }
  throw Error('Readiness did not progress with reads held')
}

it('reports the stalled phase and its observed state', async () => {
  const prelude = new Function('createFixtureTab', `return ${declarations.prelude}`)(
    createFixtureTab
  )
  const result = new Function(
    'window',
    'setTimeout',
    `return (async()=>{${prelude}await until(()=>false,'sample file read',()=>({busy:false,error:'sample refusal'}))})()`
  )({ __abeleTest: { NodeService: { getInstance: () => ({}) } } }, (callback: () => void) =>
    callback()
  )
  await expect(result).rejects.toThrow(
    'Node fixture did not settle: sample file read; observed {"busy":false,"error":"sample refusal"}'
  )
})

it('holds the tree refresh until release and restores the original port method', async () => {
  const target: PathTarget = {
    nodeId: 'sample-node',
    registrationId: 'sample-registration',
    projectId: 'sample-project',
    kind: 'worktree',
    id: 'sample-root',
  }
  const original = async () => ({ entries: [], cursor: null })
  const port = {
    tree: original,
    catalogue: async () => ({ targets: [target], folders: [], sessions: [], capabilities: [] }),
    inspect: async () => ({ entries: [], changes: [] }),
  }
  const model = new NodePathModel(
    target.nodeId,
    target.registrationId,
    port as unknown as NodePathPort,
    { get: () => undefined, set: () => {} }
  )
  model.targets.value = [target]
  model.selected.value = target.id
  const window: Record<string, { settled: boolean; close: () => Promise<void> }> = {}
  const hold = new Function(`return ${declarations.holdTree}`)()
  const release = new Function(`return ${declarations.releaseTree}`)()
  await new Function('model', 'window', 'until', `return (async()=>{${hold}})()`)(
    model,
    window,
    until
  )
  expect(window.__nodePathTreeBarrier.settled).toBe(false)
  await new Function('window', `return ${release}`)(window)
  expect(model.port.tree).toBe(original)
  expect(window.__nodePathTreeBarrier).toBeUndefined()
})

it.each([5, 2001])('renders a %s-file commit before diff reads, then cleans up', async (count) => {
  const { run, port, original, history } = fixture(count)
  const result = JSON.parse(await run())
  expect(result).toMatchObject({ count, pending: count })
  expect(port.commitFile).toBe(original)
  expect(history.openCommit.value).toBe('')
})

it('rejects a page that waits for diff reads before showing its file list', async () => {
  const { run, history, port, original } = fixture(5)
  history.open = async (hash: string) => {
    const commit = await port.commitIndex()
    await Promise.all(commit.files.map((file) => port.commitFile(undefined, commit, file)))
    history.openCommit.value = hash
  }
  await expect(run()).rejects.toThrow('Readiness did not progress with reads held')
  expect(port.commitFile).toBe(original)
})

function fixture(count: number) {
  const files = Array.from({ length: count }, (_, i) => ({ path: `sample-${i}.ts`, pending: true }))
  const commit = { hash: 'sample-hash', subject: 'Sample commit', files }
  const original = async (_target: unknown, _commit: unknown, file: (typeof files)[number]) => ({
    ...file,
    pending: false,
  })
  const port = { commitIndex: async () => commit, commitFile: original }
  const history = new NodePathHistoryModel(port as never, {} as never)
  history.commits.value = [commit] as never
  let opening: Promise<void> | undefined
  const row = {
    textContent: commit.subject,
    click: () => {
      opening = history.open(commit.hash)
    },
  }
  const leaf = {
    view: { history },
    containerEl: {
      querySelector: (selector: string) =>
        selector.endsWith('__row') ? row : history.openCommit.value ? {} : null,
      querySelectorAll: (selector: string) =>
        selector.endsWith('__row')
          ? [row]
          : history.commits.value
              .find((c) => c.hash === commit.hash)
              ?.files?.filter((f) => !f.pending),
    },
  }
  const script = new Function('prelude', 'subject', `return ${commitProbe}`)('', commit.subject)
  const run = async () => {
    try {
      return await new Function('app', 'until', 'requestAnimationFrame', `return ${script}`)(
        { workspace: { getLeavesOfType: () => [leaf] } },
        until,
        (callback: () => void) => callback()
      )
    } finally {
      await opening
    }
  }
  return { run, history, port, original }
}
