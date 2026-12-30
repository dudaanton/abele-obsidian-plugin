import { describe, expect, it } from 'vitest'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()

describe.skipIf(!available)('opening vault files without a registered view', () => {
  it('preserves editable bytes and never writes a binary preview', () => {
    const shots = shotDir('abele-code-fallback')
    const target = onPhone() ? 'phone' : 'desktop'
    const results = evalAsync<
      Array<{ name: string; type: string; correct: boolean }>
    >(`(async () => {
      const createTab = ${createFixtureTab.toString()}
      const shots = ${JSON.stringify(shots)}
      const target = ${JSON.stringify(target)}
      const shot = async (label) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const path = shots + '/' + target + '-' + label + '.png'
        if (window.__e2eHost) return await window.__e2eHost.shot(path)
        const image = await require('@electron/remote').getCurrentWebContents().capturePage()
        require('fs').writeFileSync(path, image.toPNG())
      }
      const utf16 = (text) => {
        const data = new Uint8Array(2 + 2 * text.length)
        data.set([255, 254])
        const words = new DataView(data.buffer)
        for (let i = 0; i < text.length; i++) words.setUint16(2 + i * 2, text.charCodeAt(i), true)
        return data
      }
      const utf8 = (text) => new TextEncoder().encode(text)
      const fixtures = [
        ['sample.ps1', utf16('Write-Output "Sample"\\r\\n')],
        ['sample-tool.py', utf8('print("Sample")\\n'), utf8('print("Sample")\\n# Updated\\n')],
        ['LICENSE', utf8('Sample license text.\\n')],
        ['sample-binary.blob', new Uint8Array([0x61, 0, 0x62])],
        ['sample-broken.odd', new Uint8Array([0x61, 0xc3, 0x28])],
      ]
      const output = []
      for (const [name, bytes, edited] of fixtures) {
        const path = 'Sample code fallback/' + name
        if (app.vault.getAbstractFileByPath(path)) throw new Error('Sample file already exists')
      }
      if (app.vault.getAbstractFileByPath('Sample code fallback')) throw new Error('Sample folder already exists')
      const folder = await app.vault.createFolder('Sample code fallback')
      try {
        for (const [name, bytes, edited] of fixtures) {
          const file = await app.vault.createBinary(folder.path + '/' + name, bytes.buffer)
          const leaf = createTab(app.workspace)
          const binary = name.endsWith('.blob')
          const encodingPreview = name.endsWith('.ps1') || name.endsWith('.odd')
          try {
            await leaf.openFile(file, { active: true })
            app.workspace.setActiveLeaf(leaf, { focus: true })
            const type = leaf.view.getViewType()
            const controls = leaf.view.contentEl
            const checkBanner = () => {
              const text = controls.querySelector('.abele-code-status__text')
              const inset = text ? text.getBoundingClientRect().left - controls.getBoundingClientRect().left : 0
              if (inset < 8) throw Error(name + ': read-only text inset is ' + inset + 'px')
            }
            let correct = true
            if (binary) {
              const anyway = [...controls.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Open anyway')
              correct = !!anyway && !controls.querySelector('.cm-editor') && controls.textContent.includes('This file may be binary.')
              if (!anyway) throw new Error('Binary confirmation missing for ' + name)
              const actions = anyway.closest('.abele-code-question-actions')
              const center = controls.getBoundingClientRect().left + controls.clientWidth / 2
              const buttons = [...actions.querySelectorAll('button')].map(button => button.getBoundingClientRect())
              const [first, second] = buttons
              const stacked = second && second.top >= first.bottom
              if (target === 'phone' && second && !stacked)
                throw Error(name + ': question actions did not stack on the phone')
              const centers = !second || stacked
                ? buttons.map(rect => (rect.left + rect.right) / 2)
                : [(first.left + second.right) / 2]
              if (centers.some(x => Math.abs(x - center) > 2))
                throw Error(name + ': question actions are off center: ' + JSON.stringify({ center, centers }))
              if (second && (stacked ? second.top - first.bottom : second.left - first.right) < 4)
                throw Error(name + ': question action gap is below 4px')
              await shot(name + '-question')
              anyway.click()
              for (let i = 0; i < 100 && !leaf.view.editor; i++) await new Promise((resolve) => setTimeout(resolve, 20))
              const editor = leaf.view.editor
              correct &&= editor?.contentDOM.getAttribute('contenteditable') === 'false' &&
                editor.state.readOnly && controls.textContent.includes('Read only.')
              checkBanner()
              await shot(name + '-read-only')
              if (editor) editor.dispatch({ changes: { from: 0, insert: 'unexpected write' } })
              await leaf.view.save()
            } else {
              const editor = leaf.view.editor
              correct = !!editor && editor.state.readOnly === encodingPreview && editor.state.doc.length > 0
              if (encodingPreview) {
                checkBanner()
                editor.dispatch({ changes: { from: 0, insert: 'unexpected write' } })
                await leaf.view.save()
              }
              if (edited) {
                await shot('code')
                editor.dispatch({ changes: { from: editor.state.doc.length, insert: '# Updated\\n' } })
                await leaf.view.save()
              }
            }
            await leaf.setViewState({ type: 'empty' })
            const after = new Uint8Array(await app.vault.readBinary(file))
            const expected = edited ?? bytes
            correct &&= after.length === expected.length && after.every((byte, i) => byte === expected[i])
            output.push({ name, type, correct })
          } finally {
            leaf.detach()
          }
        }
        return output
      } finally {
        await app.vault.delete(folder, true)
      }
    })()`)
    expect(results).toEqual(
      ['sample.ps1', 'sample-tool.py', 'LICENSE', 'sample-binary.blob', 'sample-broken.odd'].map(
        (name) => ({ name, type: 'abele-code', correct: true })
      )
    )
  }, 60_000)
})
