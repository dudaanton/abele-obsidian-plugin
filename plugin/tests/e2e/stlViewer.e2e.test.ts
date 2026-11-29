import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { twoObject3mf } from '../fixtures/model3mf'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const MODEL = 'sample-model.stl'
const MODEL_3MF = 'sample-build.3mf'
const NOTE = 'sample-model-viewer.md'
const NOTE_3MF = 'sample-build-viewer.md'
const SHOTS = shotDir('abele-stl')

const capture = `
  const path = ${JSON.stringify(SHOTS)} + '/' + format + '-' + ${JSON.stringify(onPhone() ? 'phone' : 'desktop')} + '-' + state + '.png'
  if (window.__e2eHost) await window.__e2eHost.shot(path)
  else {
    const fs = require('fs')
    fs.writeFileSync(path, (await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG())
  }
  return path
`

describe.skipIf(!available)('3D model tab and embed', () => {
  beforeAll(async () => {
    await evalAsync(`(async () => {
      const vertices = [[0, 0, 0], [8, 0, 0], [0, 8, 0], [0, 0, 8]]
      const faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
      const bytes = new ArrayBuffer(84 + faces.length * 50)
      const view = new DataView(bytes)
      view.setUint32(80, faces.length, true)
      faces.forEach((face, index) => {
        const [a, b, c] = face.map((vertex) => vertices[vertex])
        const u = b.map((value, axis) => value - a[axis])
        const v = c.map((value, axis) => value - a[axis])
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
        const length = Math.hypot(...normal)
        const offset = 84 + index * 50
        normal.forEach((value, axis) => view.setFloat32(offset + axis * 4, value / length, true))
        ;[a, b, c].forEach((vertex, corner) => vertex.forEach((value, axis) => view.setFloat32(offset + 12 + corner * 12 + axis * 4, value, true)))
      })
      const oldModel = app.vault.getAbstractFileByPath(${JSON.stringify(MODEL)})
      if (oldModel) await app.vault.delete(oldModel)
      const oldNote = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
      if (oldNote) await app.vault.delete(oldNote)
      for (const path of [${JSON.stringify(MODEL_3MF)}, ${JSON.stringify(NOTE_3MF)}]) {
        const old = app.vault.getAbstractFileByPath(path)
        if (old) await app.vault.delete(old)
      }
      await app.vault.createBinary(${JSON.stringify(MODEL)}, bytes)
      await app.vault.create(${JSON.stringify(NOTE)}, '![[${MODEL}|300]]')
      await app.vault.createBinary(${JSON.stringify(MODEL_3MF)}, Uint8Array.from(${JSON.stringify(Array.from(new Uint8Array(twoObject3mf())))}).buffer)
      await app.vault.create(${JSON.stringify(NOTE_3MF)}, '![[${MODEL_3MF}|300]]')
      return true
    })()`)
  })
  afterAll(async () => {
    await evalAsync(`(async () => {
      for (const leaf of app.workspace.getLeavesOfType('abele-stl')) if ([${JSON.stringify(MODEL)}, ${JSON.stringify(MODEL_3MF)}].includes(leaf.view.file?.path)) leaf.detach()
      for (const leaf of app.workspace.getLeavesOfType('markdown')) if ([${JSON.stringify(NOTE)}, ${JSON.stringify(NOTE_3MF)}].includes(leaf.view.file?.path)) leaf.detach()
      for (const path of [${JSON.stringify(NOTE)}, ${JSON.stringify(MODEL)}, ${JSON.stringify(NOTE_3MF)}, ${JSON.stringify(MODEL_3MF)}]) {
        const file = app.vault.getAbstractFileByPath(path)
        if (file) await app.vault.delete(file)
      }
      return true
    })()`)
  })
  for (const format of ['stl', '3mf'] as const)
    for (const state of ['tab', 'embed']) {
      it(`renders the ${format} ${state} and saves a screenshot`, async () => {
        const result = await evalAsync<{
          canvas: boolean
          width?: number
          shot?: string
          strayText?: string
        }>(
          `(async () => {
        const state = ${JSON.stringify(state)}
        const format = ${JSON.stringify(format)}
        const file = app.vault.getAbstractFileByPath(state === 'tab' ? (format === 'stl' ? ${JSON.stringify(MODEL)} : ${JSON.stringify(MODEL_3MF)}) : (format === 'stl' ? ${JSON.stringify(NOTE)} : ${JSON.stringify(NOTE_3MF)}))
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
        const embed = state === 'embed' ? leaf.view.containerEl.querySelector('.abele-stl-embed-source') : null
        const strayText = embed ? [...embed.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent?.trim() ?? '').join('') : ''
        const shot = await (async () => { ${capture} })()
        return { canvas: true, width, shot, strayText }
      })()`,
          45_000
        )
        expect(result.canvas).toBe(true)
        expect(result.width).toBeGreaterThan(0)
        if (state === 'embed') expect(result.width).toBeLessThanOrEqual(300)
        if (state === 'embed') expect(result.strayText).toBe('')
        expect(result.shot).toMatch(/\.png$/)
      }, 90_000)
    }
})
