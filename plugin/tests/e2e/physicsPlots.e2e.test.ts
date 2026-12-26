import { describe, expect, it } from 'vitest'
import { createChartDocsTool } from '../../src/ai/tools/ChartDocsTool'
import { evalAsync } from './helpers/githubLive'
import { isObsidianRunning } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')
const available = isObsidianRunning()
const shots = shotDir('physics-plots')

const renderProbe = `
  const contents = win.webContents
  const debuggerApi = contents.debugger
  const attached = debuggerApi.isAttached()
  const errors = []
  const consoleMessage = (event, level, message) => {
    const severity = event.level ?? level
    if (severity >= 2 || severity === 'warning' || severity === 'error')
      errors.push(event.message ?? message)
  }
  const wait = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (condition, message) => {
    const deadline = Date.now() + 12000
    while (!condition()) {
      if (Date.now() >= deadline) throw new Error(message)
      await wait(50)
    }
  }
  const point = element => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }
  }
  const mouse = (type, where, details) =>
    nativeInputCommand(debuggerApi, 'Input.dispatchMouseEvent', { type, ...where, ...details }, contents)
  const wheel = element => mouse('mouseWheel', point(element), { deltaX: 0, deltaY: 120 })
  const press = async element => {
    const at = point(element)
    await mouse('mousePressed', at, { button: 'left', buttons: 1, clickCount: 1 })
    await mouse('mouseReleased', at, { button: 'left', buttons: 0, clickCount: 1 })
  }
  const wasDark = document.body.classList.contains('theme-dark')
  const setDark = dark => {
    document.body.classList.toggle('theme-dark', dark)
    document.body.classList.toggle('theme-light', !dark)
    app.workspace.trigger('css-change')
  }
  const diagnostics = root => {
    const view = root?.querySelector('.abele-scene-view')
    const image = view?.querySelector('img')
    const canvas = view?.querySelector('canvas')
    return {
      errors,
      webgl: view?.dataset.webgl,
      canvas: canvas ? [canvas.width, canvas.height] : null,
      snapshot: image ? [image.naturalWidth, image.naturalHeight, image.complete] : null,
    }
  }
  contents.on('console-message', consoleMessage)
`
const inputCleanup = `
  contents.removeListener('console-message', consoleMessage)
  if (!attached && debuggerApi.isAttached()) debuggerApi.detach()
`

describe.skipIf(!available)('physics plots', () => {
  it.each([false, true])(
    'renders the documented plots with mobile layout %s',
    async (mobile) => {
      const docs = (await createChartDocsTool().execute('sample', {})).content[0].text
      const examples = docs.split('## Physics plots')[1].split('## Pie Charts')[0]
      const count = [...examples.matchAll(/^```yaml$/gm)].length
      expect(count).toBeGreaterThan(0)
      const note = examples.replaceAll('```yaml', '```abele-chart')
      const probe = async () => {
        const result = await evalAsync<{ counts: number[]; errors: string[] }>(
          `(async () => {
        const fixture = await app.vault.create('Sample physics plots.md', ${JSON.stringify(note)})
        const leaf = (${createFixtureTab})(app.workspace)
        const win = require('@electron/remote').getCurrentWindow()
        ${renderProbe}
        try {
          await leaf.openFile(fixture, { state: { mode: 'preview' } })
          const root = leaf.view.containerEl.querySelector('.markdown-reading-view')
          const results = []
          for (const [index, theme] of ['light', 'dark'].entries()) {
            setDark(theme === 'dark')
            await until(() => root.querySelectorAll('.abele-chart-container canvas').length >= ${count},
              'Physics plots did not render')
            const charts = [...root.querySelectorAll('.abele-chart-container')]
            for (const [plot, chart] of charts.entries()) {
              chart.scrollIntoView({ block: 'center' })
              await new Promise(resolve => setTimeout(resolve, 150))
              const image = await win.webContents.capturePage()
              require('node:fs').writeFileSync(
                ${JSON.stringify(shots)} + '/physics-' + ${JSON.stringify(mobile ? 'mobile' : 'desktop')} +
                '-' + index + '-' + plot + '.png', image.toPNG()
              )
            }
            results.push(charts.length)
          }
          return { counts: results, errors }
        } catch (error) {
          throw new Error(error.message + ': ' + JSON.stringify(errors))
        } finally {
          contents.removeListener('console-message', consoleMessage)
          setDark(wasDark)
          leaf.detach()
          await app.vault.delete(fixture)
        }
      })()`,
          40_000
        )
        expect(result.counts, JSON.stringify(result.errors)).toEqual([count, count])
      }
      if (mobile) await withEmulatedPhone(probe)
      else await probe()
    },
    90_000
  )
  it.each([false, true])(
    'keeps a still scene scrollable before rotation, mobile=%s',
    async (mobile) => {
      const docs = (await createChartDocsTool().execute('sample', {})).content[0].text
      const scene = docs.match(/```abele-3d\n[\s\S]*?\n```/)?.[0]
      expect(scene).toBeTruthy()
      const note =
        scene + '\n\n' + Array.from({ length: 60 }, (_, i) => 'Sample paragraph ' + i).join('\n\n')
      const probe = async () => {
        const result = await evalAsync<{ diagnostics: unknown }>(
          `(async () => {
        const fixture = await app.vault.create("Sample scene.md", ${JSON.stringify(note)})
        const leaf = (${createFixtureTab})(app.workspace)
        const win = require("@electron/remote").getCurrentWindow()
        ${renderProbe}
        try {
          if (!attached) debuggerApi.attach('1.3')
          await leaf.openFile(fixture, { state: { mode: "preview" } })
          const root = leaf.view.containerEl.querySelector('.markdown-reading-view')
          const scene = () => root.querySelector('.abele-scene-view')
          const snapshot = () => scene()?.querySelector('img')
          const scroll = root.querySelector('.markdown-preview-view')
          const colors = []
          for (const [index, dark] of [false, true].entries()) {
            const previous = snapshot()?.src
            const changed = document.body.classList.contains('theme-dark') !== dark
            setDark(dark)
            await until(() => snapshot()?.naturalWidth && (!changed || snapshot().src !== previous),
              'Missing themed scene snapshot')
            const pixels = document.createElement('canvas').getContext('2d')
            pixels.drawImage(snapshot(), 0, 0, 80, 60)
            const rgba = pixels.getImageData(0, 0, 80, 60).data
            const paper = [rgba[0], rgba[1], rgba[2]]
            let ink = 0
            for (let i = 0; i < rgba.length; i += 4) {
              const distance = Math.max(...paper.map((channel, j) => Math.abs(rgba[i + j] - channel)))
              if (distance > 18) ink++
            }
            colors.push({ ink, paper: paper.reduce((sum, channel) => sum + channel, 0) })
            const image = await contents.capturePage()
            require('node:fs').writeFileSync(
              ${JSON.stringify(shots)} + '/scene-' + ${JSON.stringify(mobile ? 'mobile' : 'desktop')} +
              '-' + index + '.png', image.toPNG()
            )
          }
          const initial = scene().querySelector('canvas') === null
          await wheel(scene())
          await wait(250)
          const scrolled = scroll.scrollTop > 0
          scroll.scrollTop = 0
          const control = () => root.querySelector('.abele-scene-controls button')
          await until(() => control(), 'Missing scene activation control')
          control().scrollIntoView({ block: 'nearest' })
          await wait()
          await press(control())
          await until(() => scene()?.classList.contains('is-active'), 'Scene activation did not complete')
          const activated = !!scene().querySelector('canvas')
          const activeState = diagnostics(root)
          root.ownerDocument.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
          return {
            initial, scrolled, activated, exited: !scene().querySelector('canvas'),
            visibleInBothThemes: colors.every(({ ink }) => ink > 50),
            changesPaper: colors[0].paper - colors[1].paper > 150,
            diagnostics: {...activeState, colors},
          }
        } catch (error) {
          throw new Error(error.message + ': ' + JSON.stringify(diagnostics(leaf.view?.containerEl)))
        } finally {
          ${inputCleanup}
          setDark(wasDark)
          leaf.detach()
          await app.vault.delete(fixture)
        }
      })()`,
          40_000
        )
        expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
          initial: true,
          scrolled: true,
          activated: true,
          exited: true,
          visibleInBothThemes: true,
          changesPaper: true,
        })
      }
      if (mobile) await withEmulatedPhone(probe)
      else await probe()
    },
    90_000
  )
  it.each([false, true])(
    'renders and rotates the current-loop drawing, mobile=%s',
    async (mobile) => {
      const example = (await createChartDocsTool().execute('sample', { topic: 'lecture' }))
        .content[0].text
      const note =
        example +
        '\n\n' +
        Array.from({ length: 60 }, (_, i) => 'Sample paragraph ' + i).join('\n\n')
      const probe = async () => {
        const result = await evalAsync<{ diagnostics: unknown }>(
          `(async () => {
        const fixture = await app.vault.create('Sample lecture drawing.md', ${JSON.stringify(note)})
        const leaf = (${createFixtureTab})(app.workspace)
        const win = require('@electron/remote').getCurrentWindow()
        const previous = win.getContentSize()
        ${renderProbe}
        try {
          if (!attached) debuggerApi.attach('1.3')
          if (!${mobile}) win.setContentSize(1050, 850)
          await leaf.openFile(fixture, { state: { mode: 'preview' } })
          const root = leaf.view.containerEl.querySelector('.markdown-reading-view')
          await until(() => root.querySelectorAll('.abele-lecture-notes mjx-container').length >= 5,
            'Lecture formulas did not render')
          const frame = root.querySelector('.abele-lecture')
          const plot = frame.querySelector('.abele-lecture-plot')
          const scroll = root.querySelector('.markdown-preview-view')
          const path = plot.querySelector('svg > path')
          const initial = path.getAttribute('d')
          const passive = window.getComputedStyle(plot).touchAction === 'auto'
          await wheel(plot)
          await wait()
          const scrolled = scroll.scrollTop > 0
          scroll.scrollTop = 0
          for (const [index, dark] of [false, true].entries()) {
            setDark(dark)
            await wait()
            const image = await win.webContents.capturePage()
            require('node:fs').writeFileSync(
              ${JSON.stringify(shots)} + '/lecture-' + ${JSON.stringify(mobile ? 'mobile' : 'desktop')} + '-' + index + '.png',
              image.toPNG()
            )
          }
          const button = frame.querySelector('button')
          button.scrollIntoView({ block: 'nearest' })
          await wait()
          await press(button)
          await until(() => plot.classList.contains('is-active'), 'Drawing activation did not complete')
          plot.scrollIntoView({ block: 'center' })
          await wait()
          const origin = point(plot)
          const end = { x: origin.x + 46, y: origin.y + 20 }
          await mouse('mousePressed', origin, { button: 'left', buttons: 1, clickCount: 1 })
          await mouse('mouseMoved', end, { button: 'left', buttons: 1 })
          await mouse('mouseReleased', end, { button: 'left', buttons: 0, clickCount: 1 })
          await wait()
          const rotated = path.getAttribute('d') !== initial
          root.ownerDocument.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
          await wait()
          return {
            passive, scrolled, rotated,
            reset: path.getAttribute('d') === initial && !plot.classList.contains('is-active'),
            vector: !frame.querySelector('canvas') && !!plot.querySelector('svg'),
            narrow: frame.classList.contains('is-narrow') === (frame.clientWidth < 660),
            diagnostics: { errors, paneWidth: frame.clientWidth, plotHeight: plot.clientHeight },
          }
        } catch (error) {
          throw new Error(error.message + ': ' + JSON.stringify(diagnostics(leaf.view?.containerEl)))
        } finally {
          ${inputCleanup}
          setDark(wasDark)
          if (!${mobile}) win.setContentSize(...previous)
          leaf.detach()
          await app.vault.delete(fixture)
        }
      })()`,
          40_000
        )
        expect(result, JSON.stringify(result.diagnostics)).toMatchObject({
          passive: true,
          scrolled: true,
          rotated: true,
          reset: true,
          vector: true,
          narrow: true,
        })
      }
      if (mobile) await withEmulatedPhone(probe)
      else await probe()
    },
    90_000
  )
})
