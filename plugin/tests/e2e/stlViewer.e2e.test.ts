import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const MODEL = 'sample-model.stl'
const NOTE = 'sample-model-viewer.md'
const SHOTS = shotDir('abele-stl')

const capture = `
  const path = ${JSON.stringify(SHOTS)} + '/stl-' + ${JSON.stringify(onPhone() ? 'phone' : 'desktop')} + '-' + state + '.png'
  if (window.__e2eHost) await window.__e2eHost.shot(path)
  else {
    const fs = require('fs')
    fs.writeFileSync(path, (await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG())
  }
  return path
`

describe.skipIf(!available)('STL tab and embed', () => {
  beforeAll(async () => {
    await evalAsync(`(async () => {
      const bytes = new ArrayBuffer(84 + 50)
      const view = new DataView(bytes)
      view.setUint32(80, 1, true)
      view.setFloat32(84 + 12 + 12, 1, true)
      view.setFloat32(84 + 12 + 24 + 4, 1, true)
      const oldModel = app.vault.getAbstractFileByPath(${JSON.stringify(MODEL)})
      if (oldModel) await app.vault.delete(oldModel)
      const oldNote = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
      if (oldNote) await app.vault.delete(oldNote)
      await app.vault.createBinary(${JSON.stringify(MODEL)}, bytes)
      await app.vault.create(${JSON.stringify(NOTE)}, '# Sample model\\n\\n![[${MODEL}|300]]')
      return true
    })()`)
  })
  afterAll(async () => {
    await evalAsync(`(async () => {
      for (const leaf of app.workspace.getLeavesOfType('abele-stl')) if (leaf.view.file?.path === ${JSON.stringify(MODEL)}) leaf.detach()
      for (const leaf of app.workspace.getLeavesOfType('markdown')) if (leaf.view.file?.path === ${JSON.stringify(NOTE)}) leaf.detach()
      for (const path of [${JSON.stringify(NOTE)}, ${JSON.stringify(MODEL)}]) {
        const file = app.vault.getAbstractFileByPath(path)
        if (file) await app.vault.delete(file)
      }
      return true
    })()`)
  })
  for (const state of ['tab', 'embed']) {
    it(`renders the ${state} and saves a screenshot`, async () => {
      const result = await evalAsync<{ canvas: boolean; width?: number; shot?: string }>(
        `(async () => {
        const state = ${JSON.stringify(state)}
        const file = app.vault.getAbstractFileByPath(state === 'tab' ? ${JSON.stringify(MODEL)} : ${JSON.stringify(NOTE)})
        const leaf = app.workspace.getLeaf(true)
        await leaf.openFile(file)
        if (state === 'embed') await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: 'preview', source: false }, active: true })
        app.workspace.revealLeaf(leaf)
        const until = Date.now() + 20000
        let canvas
        while (Date.now() < until && !(canvas = leaf.view.containerEl.querySelector('.abele-stl canvas'))) await new Promise((resolve) => setTimeout(resolve, 100))
        if (!canvas) return { canvas: false }
        await new Promise((resolve) => setTimeout(resolve, 500))
        const width = canvas.getBoundingClientRect().width
        const shot = await (async () => { ${capture} })()
        return { canvas: true, width, shot }
      })()`,
        45_000
      )
      expect(result.canvas).toBe(true)
      expect(result.width).toBeGreaterThan(0)
      if (state === 'embed') expect(result.width).toBeLessThanOrEqual(300)
      expect(result.shot).toMatch(/\.png$/)
    }, 90_000)
  }
})
