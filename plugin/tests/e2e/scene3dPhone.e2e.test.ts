import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { createChartDocsTool } from '../../src/ai/tools/ChartDocsTool'
import { evalAsync } from './helpers/githubLive'
import { screenshot } from './helpers/phone'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { phoneTapTarget } from './helpers/phoneTapTarget'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('phone')

const PRELUDE = `
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (label, check) => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const result = await check()
      if (result) return result
      await wait(100)
    }
    throw Error(label)
  }
  const root = () => window.__scene3dPhone?.leaf?.view.containerEl.querySelector('.markdown-reading-view')
  const block = selector => root()?.querySelector(selector)
  const visible = el => {
    if (!el || el.hidden || window.getComputedStyle(el).visibility !== 'visible') return false
    const r = el.getBoundingClientRect()
    const viewport = root().querySelector('.markdown-preview-view').getBoundingClientRect()
    return r.width > 0 && r.height > 0 &&
      r.top < Math.min(viewport.bottom, window.innerHeight) &&
      r.bottom > Math.max(viewport.top, 0)
  }
  const hasInk = async picture => {
    if (picture.tagName === 'IMG' && (!picture.complete || !picture.naturalWidth)) return false
    const bounds = picture.getBoundingClientRect()
    const raster = document.createElement('canvas')
    raster.width = 160
    raster.height = Math.max(1, Math.round(160 * bounds.height / bounds.width))
    const ctx = raster.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = window.getComputedStyle(picture).getPropertyValue('--background-primary').trim()
    ctx.fillRect(0, 0, raster.width, raster.height)
    let source = picture
    if (picture.localName === 'svg') {
      const copy = picture.cloneNode(true)
      const originals = picture.querySelectorAll('path, circle')
      copy.querySelectorAll('path, circle').forEach((shape, index) => {
        const style = window.getComputedStyle(originals[index])
        for (const property of ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity']) {
          shape.style.setProperty(property, style.getPropertyValue(property))
        }
      })
      source = new window.Image()
      source.src = 'data:image/svg+xml;charset=utf-8,' +
        window.encodeURIComponent(new window.XMLSerializer().serializeToString(copy))
      await source.decode()
    }
    ctx.drawImage(source, 0, 0, raster.width, raster.height)
    const pixels = ctx.getImageData(0, 0, raster.width, raster.height).data
    // The corner of the rendered chart or scene is its paper; ignore small antialiasing differences.
    let ink = 0
    for (let i = 4; i < pixels.length; i += 4) {
      const difference = Math.abs(pixels[i] - pixels[0]) +
        Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2])
      if (difference > 45 && ++ink >= 30) return true
    }
    return false
  }
`

const run = <T>(body: string): T => evalAsync<T>(`(async () => {${PRELUDE}${body}})()`)

const blocks = [
  { topic: 'surface', selector: '.abele-scene:has(img[alt="Wave surface"])' },
  { topic: 'coil', selector: '.abele-scene:has(img[alt="Field of a solenoid"])' },
  { topic: 'lecture', selector: '.abele-lecture' },
  { topic: 'rl', selector: '.abele-chart-container' },
] as const

function inspect(selector: string) {
  return run<number>(`
    const find = () => block(${JSON.stringify(selector)})
    // Reading view drops blocks far from the screen: walk the note until this one is attached.
    const scroller = root().querySelector('.markdown-preview-view')
    let step = 0
    const frame = await until('Missing reading-view block: ' + ${JSON.stringify(selector)}, () => {
      const found = find()
      if (found) return found
      const height = scroller.clientHeight * 0.6
      const count = Math.max(1, Math.ceil(scroller.scrollHeight / height))
      scroller.scrollTop = (step++ % count) * height
    })
    frame.scrollIntoView({ block: 'center', behavior: 'instant' })
    await until('Block is blank or formulas are missing: ' + ${JSON.stringify(selector)}, async () => {
      const current = find()
      const pictures = [...current?.querySelectorAll('.abele-scene-picture, .abele-lecture-plot svg, canvas') ?? []]
      if (!current || (pictures.length === 0 && !current.matches('.abele-chart-container'))) return false
      const formulae = [...current.querySelectorAll('.abele-lecture-notes mjx-container')]
      if (current.matches('.abele-lecture') &&
          (formulae.length !== 5 || formulae.some(formula => !formula.querySelector('svg, mjx-math')))) return false
      const visiblePictures = pictures.filter(visible)
      if (!visiblePictures.length || !(await Promise.all(visiblePictures.map(hasInk))).every(Boolean)) return false
      const scroll = root().querySelector('.markdown-preview-view')
      for (const el of [current, ...pictures, ...formulae]) {
        const bounds = el.getBoundingClientRect()
        if (bounds.left < -1 || bounds.right > window.innerWidth + 1 ||
            el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
          throw Error('Block overflows the phone: ' + ${JSON.stringify(selector)})
        }
      }
      if (scroll.scrollWidth > scroll.clientWidth + 1) throw Error('Reading view scrolls horizontally')
      return true
    })
    return root().querySelector('.markdown-preview-view').scrollTop
  `)
}

function press(selector: string, action: string) {
  run<boolean>(`
    const control = () => [...block(${JSON.stringify(selector)})?.querySelectorAll('button') ?? []]
      .find(button => button.textContent.trim() === ${JSON.stringify(action)})
    await until('Missing control: ' + ${JSON.stringify(action)}, control)
    const { x, y } = await (${phoneTapTarget})(control, wait)
    await window.__e2eHost.tap(x, y, { receipt: 'click' })
    return true
  `)
}

it('keeps 3D scenes, a lecture drawing and an RL chart painted in iPhone reading view', async () => {
  const path = 'Sample scenes ' + randomUUID() + '.md'
  const shots = shotDir('abele-scene3d-phone')
  const docs = createChartDocsTool()
  const examples = await Promise.all(
    blocks.map(async ({ topic }) => (await docs.execute('sample', { topic })).content[0].text)
  )
  const spacer = Array.from({ length: 5 }, (_, index) => 'Sample paragraph ' + (index + 1)).join(
    '\n\n'
  )
  const note = ['', ...examples, ''].join('\n\n' + spacer + '\n\n')
  try {
    run(`
      const fixture = await app.vault.create(${JSON.stringify(path)}, ${JSON.stringify(note)})
      const state = window.__scene3dPhone = { fixture }
      state.leaf = (${createFixtureTab})(app.workspace)
      await state.leaf.openFile(fixture, { state: { mode: 'preview' } })
      await app.workspace.revealLeaf(state.leaf)
      await until('Reading view did not open', root)
      return true
    `)
    for (const { topic, selector } of blocks) {
      inspect(selector)
      screenshot(`${shots}/${topic}.png`)
      if (topic !== 'surface' && topic !== 'coil') continue
      press(selector, 'Rotate scene')
      run(`
        await until('Rotation did not attach a healthy WebGL canvas', () => {
          const view = block(${JSON.stringify(selector)})?.querySelector('.abele-scene-view')
          const canvas = view?.querySelector('canvas')
          const gl = canvas?.getContext('webgl2')
          if (gl?.isContextLost()) throw Error('The active scene lost its WebGL context')
          return view?.dataset.webgl === 'active' && visible(canvas) && !!gl &&
            gl.drawingBufferWidth > 0 && gl.drawingBufferHeight > 0
        })
        return true
      `)
      press(selector, 'Exit rotation')
      run(`
        await until('Rotation did not restore the still picture', () => {
          const view = block(${JSON.stringify(selector)})?.querySelector('.abele-scene-view')
          return view?.dataset.webgl === 'snapshot' && !view.querySelector('canvas') &&
            view.querySelector('.abele-scene-picture:not([hidden])')
        })
        return true
      `)
      inspect(selector)
    }
    for (let round = 0; round < 2; round++) {
      const forward = blocks.map(({ selector }) => inspect(selector))
      const backward = [...blocks].reverse().map(({ selector }) => inspect(selector))
      for (let index = 1; index < blocks.length; index++) {
        expect(forward[index]).toBeGreaterThan(forward[index - 1])
        expect(backward[index]).toBeLessThan(backward[index - 1])
      }
    }
  } finally {
    run(`
      const state = window.__scene3dPhone
      if (state) {
        state.leaf?.detach()
        await app.vault.delete(state.fixture)
        delete window.__scene3dPhone
      }
      return true
    `)
  }
}, 300_000)
