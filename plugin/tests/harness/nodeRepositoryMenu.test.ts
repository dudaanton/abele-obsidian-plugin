import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'

it.each([
  [true, false],
  [false, false],
  [true, true],
] as const)(
  'uses connected rows and actions when the menu is replaced (row ready: %s, preview: %s)',
  async (rowReady, preview) => {
    const source = readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8')
    const operate = source.match(/const operate=async[\s\S]*?\n {6}};/)?.[0]
    expect(operate).toBeTruthy()
    const host = document.createElement('div')
    document.body.append(host)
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
        expect(host.querySelector<HTMLElement>('.modal')?.dataset.preview).toBe('true')
        expect(promptSubmits).toBe(1)
        expect(confirmationSubmits).toBe(0)
      } else expect(host.querySelector('.modal')).toBeNull()
    } finally {
      document.removeEventListener('click', click)
      host.remove()
    }
  }
)
