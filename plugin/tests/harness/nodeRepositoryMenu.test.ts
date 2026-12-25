import { modalDismiss } from '../e2e/helpers/modalDismiss'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'
import ts from 'typescript'

it('waits for the refreshed working file to admit editing before typing', async () => {
  const tree = ts.createSourceFile(
    'probe',
    readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let expression = ''
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'evalLong' &&
      node.arguments[0]?.getText(tree).includes("return 'draft retained'")
    )
      expression = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  const code = { contentEditable: 'false' }
  let reads = 0
  const prelude = `const until=async fn=>{for(let i=0;i<3;i++){const value=fn();if(value)return value;await Promise.resolve()}throw Error('Editing never ready')};const api={codeView:()=>({state:{doc:{length:1}},dispatch:()=>{throw Error('draft admitted')}})};`
  const script = new Function('prelude', 'draftText', `return ${expression}`)(
    prelude,
    'sample draft'
  )
  const result = new Function('document', `return ${script}`)({
    querySelector: () => {
      if (++reads === 2) code.contentEditable = 'true'
      return code
    },
  })
  await expect(result).rejects.toThrow('draft admitted')
  expect(reads).toBeGreaterThanOrEqual(2)
})

it('introduces the competing disk write only after save admission', async () => {
  const tree = ts.createSourceFile(
    'probe',
    readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let expression = ''
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'evalLong' &&
      node.arguments[0]?.getText(tree).includes("return 'conflict retained'")
    )
      expression = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  let admitted = false,
    written = false
  const original = async () => {
    expect(written).toBe(true)
  }
  const repository = { write: original }
  const prelude =
    'const nodes={connection:()=>({client:{repository:fixtureRepository}})};const until=async f=>{if(!f())throw Error("No conflict")};const clickUi=async()=>{admit();await repository.write()};'
  const script = new Function('prelude', 'JSON', 'resolve', 'projectPath', `return ${expression}`)(
    prelude,
    JSON,
    () => '/fake/app.ts',
    '/fake'
  )
  await new Function(
    'fixtureRepository',
    'admit',
    'require',
    'document',
    'window',
    `return ${script}`
  )(
    repository,
    () => {
      admitted = true
    },
    () => ({
      writeFileSync: () => {
        expect(admitted).toBe(true)
        written = true
      },
    }),
    { querySelector: () => ({ textContent: 'Conflict ·' }) },
    {}
  )
  expect(written).toBe(true)
  expect(repository.write).toBe(original)
})

it.each([
  [true, false],
  [false, false],
  [true, true],
  [true, true, true],
] as const)(
  'uses the current row, menu and dialog (row ready: %s, preview: %s, previous sheet: %s)',
  async (rowReady, preview, previousSheet?: boolean) => {
    const source = readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8')
    const operate = source.match(/const operate=async[\s\S]*?\n {6}};/)?.[0]
    expect(operate).toBeTruthy()
    const host = document.createElement('div')
    document.body.append(host)
    if (previousSheet) {
      const previous = host.appendChild(document.createElement('div'))
      previous.className = 'modal abele-modal'
      previous.appendChild(document.createElement('input'))
      const staleSubmit = previous.appendChild(document.createElement('button'))
      staleSubmit.textContent = 'Move'
      staleSubmit.onclick = () => previous.remove()
    }
    const row = document.createElement('div')
    if (rowReady) host.append(row)
    else queueMicrotask(() => host.append(row))
    let actions = 0
    let promptSubmits = 0
    let confirmationSubmits = 0
    let detachedDispatches = 0
    row.addEventListener('contextmenu', () => {
      if (!row.isConnected) {
        detachedDispatches++
        return
      }
      const item = document.createElement('div')
      item.className = 'menu-item'
      const title = document.createElement('span')
      title.className = 'menu-item-title'
      title.textContent = preview ? 'Move…' : 'Delete…'
      item.append(title)
      host.append(item)
      queueMicrotask(() => {
        if (item.isConnected) item.replaceWith(item.cloneNode(true))
      })
    })
    // Menu handlers are delegated: clicking a detached old element does not reach them.
    const click = (event: Event) => {
      const item = (event.target as Element).closest('.menu-item')
      if (!item) return
      actions++
      item.remove()
      const modal = document.createElement('div')
      modal.className = 'modal abele-modal'
      const button = document.createElement('button')
      button.textContent = preview ? 'Move' : 'Delete'
      button.onclick = () => {
        if (!preview) {
          modal.remove()
          return
        }
        promptSubmits++
        const confirmation = document.createElement('div')
        confirmation.className = 'modal abele-modal'
        confirmation.dataset.preview = 'true'
        const disclosure = document.createElement('button')
        disclosure.setAttribute('aria-expanded', 'false')
        const submit = document.createElement('button')
        submit.textContent = 'Move'
        submit.onclick = () => {
          confirmationSubmits++
          confirmation.remove()
        }
        confirmation.append(disclosure, submit)
        modal.replaceWith(confirmation)
      }
      modal.append(button)
      if (preview) modal.append(document.createElement('input'))
      host.append(modal)
    }
    document.addEventListener('click', click)
    const until = async (predicate: () => unknown) => {
      for (let i = 0; i < 10; i++) {
        const value = predicate()
        if (value) return value
        await Promise.resolve()
      }
      throw Error('Repository action did not settle')
    }
    try {
      await new Function(
        'row',
        'until',
        'nodes',
        'wait',
        `return (async()=>{${NODE_UI_PROBE}${operate}await operate('sample-moved.ts',${JSON.stringify(preview ? 'Move…' : 'Delete…')},${preview ? "'sample-folder'" : 'undefined'},${preview})})()`
      )(
        () => row,
        until,
        { connection: () => ({ state: { value: 'connected' } }) },
        () => Promise.resolve()
      )
      expect(actions).toBe(1)
      expect(detachedDispatches).toBe(0)
      if (preview) {
        expect(host.querySelector<HTMLElement>('.modal[data-preview]')?.dataset.preview).toBe(
          'true'
        )
        expect(promptSubmits).toBe(1)
        expect(confirmationSubmits).toBe(0)
      } else expect(host.querySelector('.modal')).toBeNull()
    } finally {
      document.removeEventListener('click', click)
      host.remove()
    }
  }
)

it('waits for dialog teardown before returning the fixture to the next case', async () => {
  const tree = ts.createSourceFile(
    'probe',
    readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  let expression = ''
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === 'evalLong' &&
      node.arguments[0]?.getText(tree).includes("return 'restored'")
    )
      expression = node.arguments[0].getText(tree)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  expect(expression).not.toBe('')
  const modal = document.createElement('div')
  modal.className = 'modal abele-modal'
  const container = document.createElement('div')
  container.className = 'modal-container'
  const close = document.createElement('button')
  close.className = 'modal-close-button'
  close.onclick = () => queueMicrotask(() => queueMicrotask(() => container.remove()))
  modal.append(close)
  container.append(modal)
  document.body.append(container)
  const prelude =
    'const until=async f=>{for(let i=0;i<20;i++){if(f())return;await Promise.resolve()}throw Error("Dialog teardown did not settle")};'
  const script = new Function('modalDismiss', 'registration', 'prelude', `return ${expression}`)(
    modalDismiss,
    'sample-registration',
    prelude
  )
  try {
    await new Function('window', 'app', `return ${script}`)(
      { __abeleTest: { NodeService: { getInstance: () => ({ remove: () => {} }) } } },
      { workspace: { getLeavesOfType: () => [] } }
    )
    expect(container.isConnected).toBe(false)
  } finally {
    container.remove()
  }
})
