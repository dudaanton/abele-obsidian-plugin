import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { columnShot } from './helpers/columnShots'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'
import { withNativeInput } from './helpers/nativeInput'
import { captureNativeClipboard, restoreNativeClipboard } from './helpers/nativeClipboard'
import { enterPhone, hasTestApi, isObsidianRunning, reloadApp } from './helpers/obsidianCli'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { WAIT_PRELUDE } from './helpers/wait'

targets('desktop')
const available = isObsidianRunning() && hasTestApi()
const selection = '**Bold** | [brackets]\n[[Folder/Note|shown]] end'
const shots = shotDir('line-link-with-text')

describe.skipIf(!available)('copy a labeled line link from the editor menu', () => {
  for (const phone of [false, true]) {
    it(`renders and opens both link formats on ${phone ? 'emulated phone' : 'desktop'}`, async () => {
      await withNativeInput(async () => {
        if (phone) await enterPhone()
        try {
          for (const markdown of [false, true]) {
            const clipboard = captureNativeClipboard()
            const token = randomUUID()
            const source = `Sample selection ${token}.md`
            const destination = `Sample pasted link ${token}.md`
            try {
              evalAsync(`(async () => {
              ${WAIT_PRELUDE}
              const configs = ['nativeMenus', 'useMarkdownLinks', 'defaultViewMode', 'livePreview']
              const state = window.__lineLinkFixture = {
                configs: configs.map(key => [key, app.vault.getConfig(key)]), files: [], leaf: null
              }
              app.vault.setConfig('nativeMenus', false)
              app.vault.setConfig('useMarkdownLinks', ${markdown})
              app.vault.setConfig('defaultViewMode', 'source')
              app.vault.setConfig('livePreview', true)
              const source = await app.vault.create(${JSON.stringify(source)}, '# Intro\\n' + ${JSON.stringify(selection)} + '\\n# End')
              state.files.push(source)
              state.leaf = (${createFixtureTab.toString()})(app.workspace)
              await state.leaf.openFile(source, {active: true})
              await app.workspace.revealLeaf(state.leaf)
              const view = state.leaf.view, editor = view.editor
              editor.setSelection({line: 1, ch: 0}, {line: 2, ch: editor.getLine(2).length})
              editor.focus()
              const content = view.contentEl.querySelector('.cm-content')
              await new Promise(requestAnimationFrame)
              if (${phone}) {
                // Use the explicit entry point of Obsidian's mobile Show context menu command.
                // Emulation still runs in Electron, where that command injects a right-click.
                const cursor = editor.coordsAtPos(editor.getCursor('head'))
                if (!cursor) throw Error('The selected text has no menu anchor')
                await view.editMode.onContextMenu(new MouseEvent('contextmenu', {
                  bubbles: true, view: content.ownerDocument.defaultView,
                  clientX: cursor.left, clientY: cursor.top
                }), true)
              } else {
                const r = content.getBoundingClientRect()
                content.dispatchEvent(new PointerEvent('contextmenu', {
                  bubbles: true, cancelable: true, button: 2, clientX: r.left + 12, clientY: r.top + 20,
                  pointerType: 'mouse'
                }))
              }
              const items = await until(() => {
                const items = [...content.ownerDocument.querySelectorAll('.menu .menu-item-title')]
                  .filter(el => el.closest('.menu').getBoundingClientRect().width > 0)
                return items.some(el => el.textContent.trim() === 'Copy link with text') && items
              })
              if (!items) throw Error('Copy link with text did not appear in the context menu')
              const index = items.findIndex(el => el.textContent.trim() === 'Copy link with text')
              if (items[index - 1]?.textContent.trim() !== 'Copy link to lines')
                throw Error('The labeled link action is out of order')
              return true
            })()`)
              columnShot(
                join(shots, `${phone ? 'phone' : 'desktop'}-${markdown ? 'markdown' : 'wiki'}.png`)
              )

              const report = evalAsync<{ copied: string; opened: string[] }>(`(async () => {
              ${WAIT_PRELUDE}
              const state = window.__lineLinkFixture
              const doc = state.leaf.view.contentEl.ownerDocument
              const clipboard = require('electron').clipboard
              const previous = clipboard.readText()
              const item = [...doc.querySelectorAll('.menu .menu-item-title')]
                .find(el => el.textContent.trim() === 'Copy link with text')
              item.closest('.menu-item').click()
              const copied = await until(() => {
                const text = clipboard.readText()
                return text !== previous && text.includes('#L2-L3') && text
              }, 5000)
              if (!copied) throw Error('The context-menu action did not copy a line link')
              if (${phone}) {
                const editor = state.leaf.view.editor
                editor.focus()
                editor.setSelection({line: 1, ch: 0}, {line: 2, ch: editor.getLine(2).length})
                clipboard.clear()
                if (!app.commands.executeCommandById('abele:copy-link-with-text'))
                  throw Error('The mobile toolbar command was unavailable with a selection')
                if (!await until(() => clipboard.readText() === copied, 5000))
                  throw Error('The mobile toolbar command did not copy the same link')
              }
              const file = await app.vault.create(${JSON.stringify(destination)}, 'Intro\\n\\n' + copied + '\\n\\nAfter')
              state.files.push(file)
              const opened = []
              for (const mode of ['preview', 'source']) {
                app.vault.setConfig('defaultViewMode', mode)
                for (const target of [state.files[0], file])
                  await state.leaf.setViewState({type: 'markdown', active: true,
                    state: {file: target.path, mode, source: false}})

                const expected = ${JSON.stringify(markdown ? 'Bold | (brackets) shown end' : 'Bold ¦ (brackets) shown end')}
                const hit = await until(() => {
                  const content = state.leaf.view.contentEl
                  if (mode === 'preview') return [...content.querySelectorAll('a.internal-link')]
                    .find(link => link.textContent === expected)
                  state.leaf.view.editor.setCursor({line: 0, ch: 0})
                  const row = [...content.querySelectorAll('.is-live-preview .cm-line')]
                    .find(line => line.innerText.trim() === expected)
                  return row?.querySelector('.cm-underline')
                })
                if (!hit) throw Error('The pasted label did not render in ' + mode)
                hit.click()
                const matching = await until(() => {
                  const view = state.leaf.view
                  if (view.file?.path !== state.files[0].path || view.getMode() !== mode) return null
                  if (mode === 'source') return view.editor?.getSelection() === ${JSON.stringify(selection)}
                  const reading = view.contentEl.querySelector('.markdown-preview-view')
                  if (!reading) return false
                  const viewport = reading.getBoundingClientRect()
                  return [...reading.querySelectorAll('.abele-line-flash')].some(block => {
                    const text = block.textContent ?? ''
                    const box = block.getBoundingClientRect()
                    return text.includes('Bold') && text.includes('shown end') &&
                      box.height > 0 && box.top >= viewport.top && box.bottom <= viewport.bottom
                  })
                }, 5000, 25)
                if (!matching) {
                  const view = state.leaf.view
                  const action = mode === 'preview' ? 'flashed on screen' : 'selected in the editor'
                  throw Error('The lines were not ' + action + ': ' + JSON.stringify({
                    openedTarget: view.file?.path === state.files[0].path, mode: view.getMode()
                  }))
                }
                opened.push(mode)
              }
              return {copied, opened}
            })()`)
              expect(report.copied.startsWith('[[')).toBe(!markdown)
              expect(report.opened).toEqual(['preview', 'source'])
            } finally {
              try {
                evalAsync(`(async () => {
                const state = window.__lineLinkFixture
                if (!state) return true
                try {
                  const doc = state.leaf?.view.contentEl.ownerDocument
                  doc?.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))
                  if (state.leaf) await (${closeFixtureLeaves.toString()})([state.leaf])
                  for (const file of state.files) await app.vault.delete(file)
                } finally {
                  for (const [key, value] of state.configs) app.vault.setConfig(key, value)
                  delete window.__lineLinkFixture
                }
                return true
              })()`)
              } finally {
                restoreNativeClipboard(clipboard)
              }
            }
          }
        } finally {
          if (phone) await reloadApp('app.emulateMobile(false)')
        }
      })
    })
  }
})
