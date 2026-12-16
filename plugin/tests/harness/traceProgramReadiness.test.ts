import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'
import ts from 'typescript'

it.each(['menu', 'margin', 'source'])(
  'consumes the connected %s before a queued replacement',
  async (replacement) => {
    const tree = ts.createSourceFile(
      'probe',
      readFileSync('tests/e2e/traceProgram.e2e.test.ts', 'utf8'),
      ts.ScriptTarget.Latest,
      true
    )
    let expression = ''
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'prelude')
        expression = node.initializer!.getText(tree)
      ts.forEachChild(node, visit)
    }
    visit(tree)
    const prelude = new Function('SHOTS', 'NODE_UI_PROBE', `return ${expression}`)(
      '/fake/shots',
      NODE_UI_PROBE
    )
    const root = document.body.appendChild(document.createElement('div'))
    root.className = 'workspace-leaf mod-active'
    const source = root.appendChild(document.createElement('div'))
    source.className = 'abele-debug-source'
    const mark = source.appendChild(document.createElement('button'))
    mark.className = 'abele-debug-source__point'
    mark.setAttribute('aria-label', 'Stop at line 4 sample')
    let opened = false
    let replaced = false
    const openMenu = (event: Event) => {
      if (!(event.currentTarget as HTMLElement).isConnected) return
      const menu = root.appendChild(document.createElement('div'))
      menu.className = 'menu'
      const item = menu.appendChild(document.createElement('div'))
      item.className = 'menu-item'
      const title = item.appendChild(document.createElement('span'))
      title.className = 'menu-item-title'
      title.textContent = 'Add record point'
      item.addEventListener('click', () => {
        if (!item.isConnected) return
        if (replacement === 'source' && !replaced) {
          replaced = true
          const next = source.cloneNode(true) as HTMLElement
          next.querySelector('button')!.addEventListener('contextmenu', openMenu)
          source.replaceWith(next)
          menu.remove()
        } else opened = true
      })
    }
    mark.addEventListener('contextmenu', openMenu)
    const query = document.querySelector.bind(document)
    const browserDocument = {
      querySelectorAll: (selector: string) => {
        const found = document.querySelectorAll(selector)
        if (replacement === 'menu' && selector === '.menu-item' && found.length)
          queueMicrotask(() => root.querySelector('.menu')?.remove())
        return found
      },
      querySelector: (selector: string) => {
        if (selector === '.abele-trace-point .multi-select-input' && opened)
          throw Error('point admitted')
        const found = query(selector)
        if (
          replacement === 'margin' &&
          selector.includes('button.abele-debug-source__point') &&
          found
        )
          queueMicrotask(() => {
            const next = mark.cloneNode(true) as HTMLElement
            next.addEventListener('contextmenu', openMenu)
            mark.replaceWith(next)
          })
        return found
      },
    }
    try {
      const run = new Function(
        'document',
        'window',
        'setTimeout',
        `return (async()=>{${prelude};await recordPoint(4,[])})()`
      )
      // A queued redraw detaches the menu previously returned by polling. The handler
      // must be consumed in that polling turn, as a connected UI control would be.
      const result = run(
        browserDocument,
        {
          __abeleTest: {
            NodeService: { getInstance: () => ({}) },
            ChatService: { getInstance: () => ({}) },
          },
        },
        (callback: () => void) => {
          callback()
        }
      )
      await expect(result).rejects.toThrow('point admitted')
      expect(opened).toBe(true)
    } finally {
      root.remove()
    }
  }
)
