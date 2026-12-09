import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it.each([true, false])(
  'uses connected rows and actions when the menu is replaced (row ready: %s)',
  async (rowReady) => {
    const source = readFileSync('tests/e2e/nodeRepository.e2e.test.ts', 'utf8')
    const operate = source.match(/const operate=async[\s\S]*?\n {6}};/)?.[0]
    expect(operate).toBeTruthy()
    const host = document.createElement('div')
    document.body.append(host)
    const row = document.createElement('div')
    if (rowReady) host.append(row)
    else queueMicrotask(() => host.append(row))
    let actions = 0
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
      title.textContent = 'Delete…'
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
      button.textContent = 'Delete'
      button.onclick = () => modal.remove()
      modal.append(button)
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
        `return (async()=>{${operate}await operate('sample-moved.ts','Delete…')})()`
      )(
        () => row,
        until,
        { connection: () => ({ state: { value: 'connected' } }) },
        () => Promise.resolve()
      )
      expect(actions).toBe(1)
      expect(detachedDispatches).toBe(0)
      expect(host.querySelector('.modal')).toBeNull()
    } finally {
      document.removeEventListener('click', click)
      host.remove()
    }
  }
)
