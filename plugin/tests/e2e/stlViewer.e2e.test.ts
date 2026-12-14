import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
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
      await app.vault.create(${JSON.stringify(NOTE)}, '# Sample model\\n\\n![[${MODEL}|300]]\\n')
      await app.vault.createBinary(${JSON.stringify(MODEL_3MF)}, Uint8Array.from(${JSON.stringify(Array.from(new Uint8Array(twoObject3mf())))}).buffer)
      await app.vault.create(${JSON.stringify(NOTE_3MF)}, '# Sample build\\n\\n![[${MODEL_3MF}|300]]\\n')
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
    for (const state of ['tab', 'embed', 'live-preview']) {
      it(`renders the ${format} ${state} and saves a screenshot`, async () => {
        const result = await evalAsync<{
          canvas: boolean
          width?: number
          shot?: string
          strayText?: string
          stayedInNote?: boolean
          rotated?: boolean
        }>(
          `(async () => {
        const state = ${JSON.stringify(state)}
        const format = ${JSON.stringify(format)}
        const file = app.vault.getAbstractFileByPath(state === 'tab' ? (format === 'stl' ? ${JSON.stringify(MODEL)} : ${JSON.stringify(MODEL_3MF)}) : (format === 'stl' ? ${JSON.stringify(NOTE)} : ${JSON.stringify(NOTE_3MF)}))
        const leaf = (${createFixtureTab})(app.workspace, true)
        await leaf.openFile(file)
        if (state !== 'tab') await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode: state === 'live-preview' ? 'source' : 'preview', source: false }, active: true })
        if (state === 'live-preview') leaf.view.editor?.setCursor({ line: 0, ch: 0 })
        app.workspace.revealLeaf(leaf)
        const until = Date.now() + 20000
        let canvas
        while (Date.now() < until && !(canvas = leaf.view.containerEl.querySelector('.abele-stl canvas'))) await new Promise((resolve) => setTimeout(resolve, 100))
        if (!canvas) return { canvas: false }
        await new Promise((resolve) => setTimeout(resolve, 500))
        const width = canvas.getBoundingClientRect().width
        const embed = state !== 'tab' ? leaf.view.containerEl.querySelector('.abele-stl-embed-source') : null
        const strayText = embed ? [...embed.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent?.trim() ?? '').join('') : ''
        let stayedInNote = true
        let rotated = true
        if (embed) {
          const pixels = () => new Promise((resolve) => requestAnimationFrame(() => resolve(canvas.toDataURL())))
          leaf.view.containerEl.querySelector('.abele-stl-reset').click()
          const before = await pixels()
          const rect = canvas.getBoundingClientRect()
          const pointerType = ${JSON.stringify(onPhone() ? 'touch' : 'mouse')}
          const send = (type, x, buttons) => canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 1, pointerType, isPrimary: true,
            button: 0, buttons, clientX: rect.left + x, clientY: rect.top + rect.height / 2,
          }))
          // Synthetic pointers cannot acquire browser pointer capture.
          const originalCapture = canvas.setPointerCapture
          const originalRelease = canvas.releasePointerCapture
          canvas.setPointerCapture = () => {}
          canvas.releasePointerCapture = () => {}
          try {
            send('pointerdown', rect.width / 2, 1)
            canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
            send('pointermove', rect.width / 2 + 60, 1)
            const after = await pixels()
            rotated = before !== after
            send('pointerup', rect.width / 2 + 60, 0)
            canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
            await new Promise((resolve) => setTimeout(resolve, 200))
            stayedInNote = app.workspace.getActiveFile()?.path === file.path && leaf.view.file?.path === file.path
          } finally {
            canvas.setPointerCapture = originalCapture
            canvas.releasePointerCapture = originalRelease
          }
        }
        const shot = await (async () => { ${capture} })()
        return { canvas: true, width, shot, strayText, stayedInNote, rotated }
      })()`,
          45_000
        )
        expect(result.canvas).toBe(true)
        expect(result.width).toBeGreaterThan(0)
        if (state !== 'tab') expect(result.width).toBeLessThanOrEqual(300)
        if (state !== 'tab') expect(result.strayText).toBe('')
        if (state !== 'tab') expect(result.stayedInNote).toBe(true)
        if (state !== 'tab') expect(result.rotated).toBe(true)
        expect(result.shot).toMatch(/\.png$/)
      }, 90_000)
    }
})
