import { phoneTapTarget } from './helpers/phoneTapTarget'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { modalDismiss } from './helpers/modalDismiss'
/**
 * The mermaid viewer in the running app: a note holding a flowchart far wider than any note,
 * shown in reading view, in Live Preview and on a phone.
 *
 * The note is written at the vault's root for the length of this file and deleted after it, so
 * the fixture vault ends with nothing but `ScaleTest/` in it. Pele needs no vault trust state.
 *
 * Pictures go to `/tmp/abele-mermaid/` — look at them.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  evalJson,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  phoneEntry,
  reloadApp,
} from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')

const available = isObsidianRunning() && hasTestApi()
const NOTE = 'Mermaid viewer e2e.md'
const SHOTS = shotDir('abele-mermaid')
const PHONE = { width: 390, height: 844 }

/** Forty boxes in one row, with a branch under every fifth: far wider than any note. */
const FLOWCHART = [
  'graph LR',
  ...Array.from(
    { length: 40 },
    (_, i) => `  N${i}[Step number ${i}] --> N${i + 1}[Step number ${i + 1}]`
  ),
  ...Array.from({ length: 8 }, (_, i) => `  N${i * 5} --> B${i}{{Branch ${i}}}`),
].join('\n')

const CONTENT = `# Mermaid viewer\n\nA diagram wider than the note.\n\n\`\`\`mermaid\n${FLOWCHART}\n\`\`\`\n\nAfter the diagram.\n`

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const PRELUDE = `
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (fn, ms = 20000) => {
    const deadline = Date.now() + ms
    while (Date.now() < deadline) {
      try { const v = fn(); if (v) return v } catch {}
      await wait(100)
    }
    return null
  }
  const leafOf = () => app.workspace.getLeavesOfType('markdown').find((l) => l.view.file?.path === ${JSON.stringify(NOTE)})
  /** The viewer's canvas once a drawing is in it and fitted, which is when it has a transform. */
  const drawn = (root) => {
    const c = root.querySelector('.abele-mermaid__canvas')
    return c && c.querySelector('svg') && c.style.transform ? c : null
  }
  const scaleOf = (canvas) => Number(/scale\\(([\\d.]+)\\)/.exec(canvas.style.transform)?.[1])
  const shoot = async (name) => {
    const path = ${JSON.stringify(SHOTS)} + '/' + name + '.png'
    if (window.__e2eHost) return window.__e2eHost.shot(path)
    require('fs').mkdirSync(${JSON.stringify(SHOTS)}, { recursive: true })
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const img = await Promise.race([require('@electron/remote').getCurrentWebContents().capturePage(), wait(8000).then(() => null)])
        if (img) { require('fs').writeFileSync(path, img.toPNG()); return path }
      } catch (e) { await wait(500) }
    }
    return 'no picture'
  }
  const openNote = async (mode) => {
    const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
    let leaf = leafOf()
    if (!leaf) { leaf = app.workspace.getLeaf(false); await leaf.openFile(file) }
    await leaf.setViewState({ type: 'markdown', state: { file: file.path, mode, source: false }, active: true })
    app.workspace.revealLeaf(leaf)
    return leaf
  }
`

const windowSize = (): [number, number] =>
  evalJson<[number, number]>(
    onPhone()
      ? '[window.innerWidth, window.innerHeight]'
      : `require('@electron/remote').getCurrentWindow().getContentSize()`
  )

const setWindowSize = async (width: number, height: number): Promise<void> => {
  if (onPhone()) return
  evalRaw(
    `(() => { require('@electron/remote').getCurrentWindow().setContentSize(${width}, ${height}); return 'ok' })()`,
    30_000
  )
  await pause(1500)
}

const reload = async (how: string): Promise<void> => {
  if (!onPhone()) await reloadApp(how)
}

function diagramStateCases(phoneLayout: boolean): void {
  it.each([
    ['flowchart', 'flowchart LR\n A[Draft] --> B[Done]'],
    ['sequence', 'sequenceDiagram\n Alice->>Bob: Hello'],
    ['gantt', 'gantt\n dateFormat YYYY-MM-DD\n section Work\n Draft :2026-01-01, 3d'],
    ['xy', 'xychart-beta\n x-axis [Jan, Feb]\n bar [3, 6]'],
    ['error', 'flowchart LR\n A[broken'],
  ])(
    'renders pele alias and captures %s in both themes',
    async (name, source) => {
      const savedSize = windowSize()
      const stateClasses: Record<string, string> = {
        flowchart: 'flowchart',
        sequence: 'sequence',
        gantt: 'gantt',
        xy: 'xychart',
      }
      const stateSelector =
        name === 'error'
          ? '.abele-mermaid__error-text'
          : '.abele-mermaid__canvas svg.pele-' + stateClasses[name]
      const r = evalAsync<{
        error?: string
        shots: string[]
        colours: string[]
        sourceVisible: boolean
      }>(
        `(async () => {
        ${PRELUDE}
        const file = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
        const original = await app.vault.read(file)
        const config = window.__abeleTest.AbeleConfig.getInstance()
        const enabled = config.mermaidViewer
        const theme = { light: document.body.classList.contains('theme-light'), dark: document.body.classList.contains('theme-dark') }
        const shots = [], colours = []
        try {
          config.mermaidViewer = true
          await app.vault.modify(file, '# Sample diagram\\n\\n' + '\`\`\`pele\\n' + ${JSON.stringify(source)} + '\\n\`\`\`\\n')
          const leaf = await openNote('preview')
          for (const width of (${JSON.stringify(phoneLayout)} ? [window.innerWidth] : [1280])) {
            if (!window.__e2eHost && !${JSON.stringify(phoneLayout)}) require('@electron/remote').getCurrentWindow().setContentSize(width, width === 390 ? 844 : 800)
            for (const mode of ['light', 'dark']) {
              document.body.classList.toggle('theme-light', mode === 'light')
              document.body.classList.toggle('theme-dark', mode === 'dark')
              await leaf.view.previewMode.rerender(true)
              const root = leaf.view.containerEl
              const found = await until(() => root.querySelector(${JSON.stringify(stateSelector)}))
              if (!found) return { error: 'missing pele state', shots, colours }
              if (${JSON.stringify(name)} === 'error' && !/Line \\d+, column \\d+/.test(found.textContent)) return { error: 'missing error location', shots, colours }
              if (${JSON.stringify(name)} === 'error') {
                const text = found.textContent
                if (text.split('^').length !== 2 || !text.includes(${JSON.stringify(' A[broken\n         ^')}) || !text.endsWith('Line 2, column 10') || !text.includes('end of diagram'))
                  return { error: 'error excerpt is duplicated or not located in the source', shots, colours }
              }
              found.scrollIntoView({ block: 'center' })
              await wait(400)
              if (${JSON.stringify(name)} !== 'error') colours.push(getComputedStyle(found).color)
              shots.push(await shoot('pele-' + ${JSON.stringify(name)} + '-' + mode + '-' + ${JSON.stringify(phoneLayout ? 'phone' : 'desktop')} + '-' + width))
            }
          }
          config.mermaidViewer = false
          await leaf.view.previewMode.rerender(true)
          const code = await until(() => leaf.view.containerEl.querySelector('pre > code.language-text'))
          return { shots, colours, sourceVisible: !!code && code.textContent.includes(${JSON.stringify(source)}) && !leaf.view.containerEl.querySelector('svg.pele, .mermaid') }
        } finally {
          config.mermaidViewer = enabled
          document.body.classList.toggle('theme-light', theme.light)
          document.body.classList.toggle('theme-dark', theme.dark)
          await app.vault.modify(file, original)
          const leaf = leafOf()
          if (leaf) await leaf.view.previewMode.rerender(true)
        }
      })()`,
        120_000
      )
      await setWindowSize(...savedSize)
      expect(r.error).toBeUndefined()
      expect(r.shots).toHaveLength(2)
      expect(r.shots.every((shot) => shot.endsWith('.png'))).toBe(true)
      expect(r.sourceVisible).toBe(true)
      if (name !== 'error') {
        expect(r.colours[0]).not.toBe(r.colours[1])
      }
    },
    180_000
  )
}

const EXPORT_CASES = [
  ['flowchart', 'mermaid', 'flowchart LR\n A["Sample <b>label</b> $x^2$"] --> B[Finish]'],
  ['xy', 'pele', 'xychart-beta\n title "Sample values"\n x-axis [First, Second]\n bar [3, 6]'],
  [
    'circuit',
    'pele',
    'circuit\ntitle Sample circuit\nE: emf "E"\nR: R "$R_1$"\nnet high: E.b R.1\nnet low: E.a R.2',
  ],
  [
    'scene',
    'abele-3d',
    'title: Sample surface\naxes: { x: { min: -2, max: 2 }, y: { min: -2, max: 2 }, z: { min: -1, max: 1 } }\nobjects:\n  - { type: surface, z: "sin(x) * cos(y)", samples: [12, 12] }',
  ],
  [
    'lecture',
    'abele-3d',
    String.raw`look: drawing
title: Sample angle
points:
  A: [-1, 0, 0]
  B: [1, 0, 0]
  C: [1, 1, 0]
objects:
  - { type: wire, points: [A, B, C], label: '$x^2$' }
notes:
  - '$\sqrt{x^2 + y^2}$'
  - '$\frac{a}{b}$'
  - '$\left(\begin{matrix}1\\2\\3\end{matrix}\right)$'`,
  ],
  [
    'physics',
    'abele-chart',
    'title: Sample ramp\nx: { variable: t, min: 0, max: 1 }\nseries: [{ name: "$t^2$", formula: "t^2" }]',
  ],
] as const

function diagramExportCases() {
  it.each(EXPORT_CASES)(
    'copies and saves the whole %s as a PNG',
    (name, language, source) => {
      const report = evalAsync<{
        size: number[]
        expected: number[]
        copiedSize: number[]
        signature: number[]
        copiedSignature: number[]
        colours: number
        copiedColours: number
        glyphInk: { group: string; ink: boolean }[]
        copiedGlyphInk: { group: string; ink: boolean }[]
        dragged: boolean
        unchanged: boolean
        png: string
        copiedPng?: string
        copiedExpected: number[]
        geometryDiagnostic: unknown
        shot: string
      }>(
        `(async () => {
        ${PRELUDE}
        const file = app.vault.getFileByPath(${JSON.stringify(NOTE)})
        const original = await app.vault.read(file)
        const content = '# Sample export\\n\\n' + '\`\`\`' + ${JSON.stringify(language)} + '\\n' + ${JSON.stringify(source)} + '\\n\`\`\`\\n'
        const phone = ${onPhone()}
        const kind = ${JSON.stringify(name)}
        const debug = console.debug
        const exportFailures = []
        const describeError = error => error instanceof AggregateError
          ? error.message + ': ' + Array.from(error.errors, describeError).join('; ')
          : String(error?.message || error)
        console.debug = (...args) => {
          if (String(args[0]).includes('diagram') && String(args[0]).includes('failed'))
            exportFailures.push(args.map(describeError).join(' '))
          debug.apply(console, args)
        }
        const fail = message => Error(kind + ': ' + message + ' (' + (exportFailures.join(' | ') || 'no export diagnostic') + ')')
        const dismissKeyboard = async () => {
          if (!phone) return
          document.activeElement?.blur()
          await window.Capacitor?.Plugins?.Keyboard?.hide?.().catch(() => {})
          if (!(await until(() => [document.body, document.documentElement].every(el =>
            !(parseFloat(getComputedStyle(el).getPropertyValue('--keyboard-height')) > 0)
          ), 5000))) throw fail('Keyboard did not close')
        }
        const drawers = [app.workspace.leftSplit, app.workspace.rightSplit]
        const originallyCollapsed = drawers.map(drawer => drawer.collapsed)
        const closeDrawers = async () => {
          if (!phone) return
          for (const drawer of drawers) if (!drawer.collapsed) drawer.collapse()
          if (!(await until(() => drawers.every(drawer => drawer.collapsed), 5000)))
            throw fail('A sidebar remained open before a gesture')
        }
        const select = (name) => (window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).find(
          item => item.querySelector('.menu-item-title')?.textContent?.trim() === name
        )
        const clipboard = navigator.clipboard
        const write = clipboard.write
        let copied
        const initial = new Set(app.vault.getFiles().map(file => file.path))
        let attachment
        clipboard.write = async ([item]) => { copied = await item.getType('image/png') }
        try {
          await dismissKeyboard()
          await app.vault.modify(file, content)
          const leaf = await openNote('preview')
          await dismissKeyboard()
          leaf.view.containerEl.querySelector('.markdown-preview-view')?.scrollTo(0, 0)
          await leaf.view.previewMode.rerender(true)
          const resolveFrame = () => {
            const pane = leaf.view.containerEl.querySelector('.markdown-preview-view')
            if (!pane) return null
            if (kind === 'scene') return pane.querySelector('.abele-scene-view[data-webgl="snapshot"]')
            if (kind === 'physics') return pane.querySelector('.abele-chart-container:has(canvas, svg)')
            if (kind === 'lecture') return pane.querySelector('.abele-lecture-frame:has(mjx-container :is(svg, mjx-math))')
            return drawn(pane)?.closest('.abele-mermaid__frame')
          }
          const frame = await until(resolveFrame)
          if (!frame) throw fail('Drawing did not render in reading view')
          frame.scrollIntoView({ block: 'center' })
          await wait(200)
          const point = async () => {
            if (phone) {
              await closeDrawers()
              return (${phoneTapTarget})(resolveFrame, wait, 10000, 48)
            }
            const currentFrame = resolveFrame()
            if (!currentFrame) throw fail('Drawing disappeared before the gesture')
            const box = currentFrame.getBoundingClientRect()
            return { x: box.left + Math.min(box.width / 2, 100), y: box.top + Math.min(box.height / 2, 100) }
          }
          let dragged = false
          if (phone) {
            const { x, y } = await point()
            const bottom = (window.visualViewport?.offsetTop ?? 0) + (window.visualViewport?.height ?? window.innerHeight)
            const endY = y + (bottom - y > 128 ? 80 : -80)
            await window.__e2eHost.swipe(x, y, x, endY, { velocity: 250 })
            await wait(650)
            dragged = !!select('Save to vault')
            frame.scrollIntoView({ block: 'center' })
            await wait(200)
          }
          const menu = async () => {
            const { x, y } = await point()
            const snapshot = geometry()
            const events = []
            if (phone) {
              const listener = event => events.push(event.type + ' on ' + (event.target?.nodeName ?? '?'))
              const types = ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu']
              for (const type of types) document.addEventListener(type, listener, true)
              try {
                await window.__e2eHost.longPress(x, y)
              } finally {
                for (const type of types) document.removeEventListener(type, listener, true)
              }
            } else resolveFrame()?.dispatchEvent(new MouseEvent('contextmenu', {
              bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y,
            }))
            await until(() => select('Save to vault') || exportFailures.length, 15000)
            const save = select('Save to vault')
            if (!save) {
              const receipt = phone
                ? '. Page received: ' + (events.join(', ') || 'no pointer events')
                  + '. A native callout can intercept touches and cannot be dismissed from the page'
                : ''
              throw fail('Drawing export menu did not offer PNG' + receipt)
            }
            return { save, snapshot }
          }
          const geometry = () => {
          const frame = resolveFrame()
          const bounds = frame?.getBoundingClientRect()
          const svg = frame?.querySelector('.abele-mermaid__canvas > svg')
          const plot = svg?.parentElement
          const width = plot ? parseFloat(plot.style.width) || svg.width.baseVal.value : frame?.clientWidth ?? 0
          const heading = frame?.parentElement?.querySelector(':scope > .abele-scene-title')
          const titleHeight = heading?.offsetHeight ?? 0
          const height = plot ? parseFloat(plot.style.height) || svg.height.baseVal.value : (frame?.clientHeight ?? 0) + titleHeight
          const factor = Math.min(2, 4096 / width, 4096 / height)
          const expected = [Math.floor(width * factor), Math.floor(height * factor)]
          const glyphBoxes = []
          const diagnostic = { attached: !!frame?.isConnected, glyphCount: frame?.querySelectorAll('mjx-c').length ?? 0, groups: {} }
          const collect = (selector, groupOf) => {
            for (const formula of frame?.querySelectorAll(selector) ?? []) {
              const glyphs = new Set(formula.querySelectorAll('mjx-c'))
              const walker = document.createTreeWalker(formula, window.NodeFilter.SHOW_TEXT)
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const parent = node.parentElement
                if (node.textContent.trim() && parent && !parent.closest('mjx-mark, style, script')) {
                  glyphs.add(parent)
                }
              }
              for (const glyph of glyphs) {
                const group = groupOf(glyph)
                const text = Array.from(glyph.childNodes)
                  .filter(node => node.nodeType === 3).map(node => node.textContent).join('').trim()
                const value = text || getComputedStyle(glyph, '::before').content
                const record = diagnostic.groups[group] ??= { count: 0, values: [] }
                record.count++
                record.values.push(value)
                if (!text && !/^['"]/.test(value)) continue
                if (glyph.closest('mjx-stretchy-v') && text) {
                  for (const node of glyph.childNodes) {
                    if (node.nodeType !== 3 || !node.textContent.trim()) continue
                    const range = document.createRange()
                    range.selectNodeContents(node)
                    const boxes = Array.from(range.getClientRects()).filter(rect => rect.width && rect.height)
                    const rect = boxes[Math.floor(boxes.length / 2)]
                    if (rect) glyphBoxes.push({ group, rect })
                  }
                } else {
                  const rect = glyph.getBoundingClientRect()
                  if (rect.width && rect.height) glyphBoxes.push({ group, rect })
                }
              }
            }
          }
          if (kind === 'lecture') {
            collect('.abele-lecture-label mjx-container', () => 'label')
            collect('.abele-lecture-notes mjx-container', glyph => {
              if (glyph.closest('mjx-mfrac')) return 'fraction'
              if (glyph.closest('mjx-beg')) return 'bracket start'
              if (glyph.closest('mjx-end')) return 'bracket end'
              if (glyph.closest('mjx-ext')) return 'bracket extension'
              return 'note'
            })
          }
          if (kind === 'flowchart') {
            collect('mjx-container', () => 'flowchart')
            if (!glyphBoxes.length && svg) {
              // Pele may draw the formula label as ordinary HTML or SVG text.
              const walker = document.createTreeWalker(svg, window.NodeFilter.SHOW_TEXT)
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const start = node.textContent.indexOf('x^2')
                if (start < 0 || node.parentElement.closest('style, defs')) continue
                const parent = node.parentElement
                for (let i = start; i < start + 3; i++) {
                  let rect
                  if (typeof parent.getExtentOfChar === 'function') {
                    const box = parent.getExtentOfChar(i)
                    const matrix = parent.getScreenCTM()
                    if (!matrix) continue
                    const transform = new window.DOMMatrix([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f])
                    const a = transform.transformPoint({ x: box.x, y: box.y })
                    const b = transform.transformPoint({ x: box.x + box.width, y: box.y + box.height })
                    rect = { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y }
                  } else {
                    const range = document.createRange()
                    range.setStart(node, i)
                    range.setEnd(node, i + 1)
                    rect = range.getBoundingClientRect()
                  }
                  glyphBoxes.push({ group: 'flowchart', rect })
                }
                break
              }
            }
          }
          const pictureBounds = svg?.getBoundingClientRect() ?? (bounds && {
            left: bounds.left, top: bounds.top - titleHeight,
            width: bounds.width, height: bounds.height + titleHeight,
          })
          return { expected, glyphBoxes, pictureBounds, diagnostic }
          }
          const { snapshot: copyGeometry } = await menu()
          const shot = await shoot('export-menu-' + (phone ? 'phone-' : 'desktop-') + kind)
          const copy = select('Copy as image')
          if (!copy) throw fail('Missing copy action')
          copy.click()
          if (!(await until(() => copied, 5000))) throw fail('Clipboard did not receive PNG')
          if (!(await until(() => !select('Save to vault'), 5000))) throw Error('Copy menu stayed open')
          const { save, snapshot: saveGeometry } = await menu()
          save.click()
          attachment = await until(() => app.vault.getFiles().find(file => file.extension === 'png' && !initial.has(file.path)))
          if (!attachment) throw fail('No PNG saved to the vault')
          const bytes = new Uint8Array(await app.vault.readBinary(attachment))
          const copiedBytes = new Uint8Array(await copied.arrayBuffer())
          const inspect = async (blob, { glyphBoxes, pictureBounds }) => {
            const url = URL.createObjectURL(blob)
            try {
              const picture = new Image()
              picture.src = url
              await picture.decode()
              const sample = document.createElement('canvas')
              sample.width = picture.naturalWidth
              sample.height = picture.naturalHeight
              const ctx = sample.getContext('2d')
              ctx.drawImage(picture, 0, 0)
              const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data
              const colours = new Set()
              for (let i = 0; i < pixels.length; i += 28)
                colours.add(pixels[i] + ',' + pixels[i + 1] + ',' + pixels[i + 2])
              const glyphInk = (pictureBounds ? glyphBoxes : []).map(({ group, rect: f }) => {
                const left = Math.max(0, Math.floor((f.left - pictureBounds.left) * sample.width / pictureBounds.width))
                const top = Math.max(0, Math.floor((f.top - pictureBounds.top) * sample.height / pictureBounds.height))
                const w = Math.max(1, Math.ceil(f.width * sample.width / pictureBounds.width))
                const h = Math.max(1, Math.ceil(f.height * sample.height / pictureBounds.height))
                const pixels = ctx.getImageData(left, top, w, h).data
                // Ignore full-width horizontal rules: the vinculum alone cannot pass.
                let ink = false
                for (let row = 0; row < h; row++) {
                  let dark = 0
                  for (let col = 0; col < w; col++) {
                    const i = (row * w + col) * 4
                    if (Math.abs(pixels[i] - pixels[0]) + Math.abs(pixels[i + 1] - pixels[1]) + Math.abs(pixels[i + 2] - pixels[2]) > 75) dark++
                  }
                  if (dark > 0 && dark < w) { ink = true; break }
                }
                return { group, ink }
              })
              return { size: [sample.width, sample.height], colours: colours.size, glyphInk }
            } finally {
              URL.revokeObjectURL(url)
            }
          }
          const result = await inspect(new Blob([bytes], { type: 'image/png' }), saveGeometry)
          const clipboardResult = await inspect(copied, copyGeometry)
          const encode = bytes => {
            let png = ''
            for (let i = 0; i < bytes.length; i += 0x4000) png += String.fromCharCode(...bytes.subarray(i, i + 0x4000))
            return btoa(png)
          }
          const differ = bytes.length !== copiedBytes.length || bytes.some((byte, i) => byte !== copiedBytes[i])
          return {
            ...result, expected: saveGeometry.expected, copiedExpected: copyGeometry.expected,
            geometryDiagnostic: { saved: saveGeometry.diagnostic, copied: copyGeometry.diagnostic },
            dragged, shot, copiedGlyphInk: clipboardResult.glyphInk,
            copiedSize: clipboardResult.size, copiedColours: clipboardResult.colours,
            signature: [...bytes.slice(0, 8)], png: encode(bytes),
            copiedPng: differ ? encode(copiedBytes) : undefined,
            copiedSignature: [...copiedBytes.slice(0, 8)],
            unchanged: await app.vault.read(file) === content,
          }
        } finally {
          console.debug = debug
          clipboard.write = write
          try {
            if (attachment) await app.vault.delete(attachment)
            await app.vault.modify(file, original)
            await leafOf()?.view.previewMode.rerender(true)
          } finally {
            if (phone) drawers.forEach((drawer, i) => {
              if (originallyCollapsed[i] && !drawer.collapsed) drawer.collapse()
              if (!originallyCollapsed[i] && drawer.collapsed) drawer.expand()
            })
          }
        }
      })()`,
        90_000
      )
      const shotName = `exported-${onPhone() ? 'phone' : 'desktop'}-${name}`
      writeFileSync(join(SHOTS, shotName + '.png'), Buffer.from(report.png, 'base64'))
      if (report.copiedPng)
        writeFileSync(
          join(SHOTS, shotName + '-copied.png'),
          Buffer.from(report.copiedPng, 'base64')
        )
      const diagnostic = JSON.stringify(report.geometryDiagnostic)
      expect(report.signature).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
      expect(report.copiedSignature).toEqual(report.signature)
      expect(report.size, diagnostic).toEqual(report.expected)
      expect(report.copiedSize, diagnostic).toEqual(report.copiedExpected)
      expect(report.colours).toBeGreaterThan(1)
      expect(report.copiedColours).toBeGreaterThan(1)
      expect(report.dragged).toBe(false)
      expect(report.unchanged).toBe(true)
      for (const glyphs of [report.glyphInk, report.copiedGlyphInk]) {
        if (name === 'lecture') {
          expect(
            glyphs.filter(({ group }) => group === 'label').length,
            diagnostic
          ).toBeGreaterThanOrEqual(2)
          expect(
            glyphs.filter(({ group }) => group === 'note').length,
            diagnostic
          ).toBeGreaterThanOrEqual(5)
          expect(
            glyphs.filter(({ group }) => group === 'fraction').length,
            diagnostic
          ).toBeGreaterThanOrEqual(2)
          for (const part of ['bracket start', 'bracket extension', 'bracket end']) {
            expect(
              glyphs.filter(({ group }) => group === part),
              diagnostic
            ).toHaveLength(2)
          }
        }
        if (name === 'flowchart') expect(glyphs.length, diagnostic).toBeGreaterThanOrEqual(2)
      }
      expect(report.glyphInk.filter(({ ink }) => !ink)).toEqual([])
      expect(report.copiedGlyphInk.filter(({ ink }) => !ink)).toEqual([])
      expect(report.shot).toMatch(/\.png$/)
    },
    120_000
  )
}

describe.skipIf(!available)('the mermaid viewer', () => {
  let desktop: {
    size: [number, number]
    readable: boolean
    panels: [boolean, boolean]
  }

  beforeAll(async () => {
    desktop = evalJson(`({
      size: window.__e2eHost ? [window.innerWidth, window.innerHeight] : require('@electron/remote').getCurrentWindow().getContentSize(),
      readable: app.vault.getConfig('readableLineLength'),
      panels: [app.workspace.leftSplit.collapsed, app.workspace.rightSplit.collapsed],
    })`)
    await setWindowSize(1280, 800)
    evalAsync(`(async () => {
      // Full screen must enlarge even an unrestricted note, not just a reading-width column.
      app.vault.setConfig('readableLineLength', false)
      app.workspace.leftSplit.collapse()
      app.workspace.rightSplit.collapse()
      const old = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
      if (old) await app.vault.delete(old)
      await app.vault.create(${JSON.stringify(NOTE)}, ${JSON.stringify(CONTENT)})
      return { ok: true }
    })()`)
  })

  afterAll(async () => {
    evalAsync(`(async () => {
      for (const l of app.workspace.getLeavesOfType('markdown'))
        if (l.view.file?.path === ${JSON.stringify(NOTE)}) l.detach()
      const f = app.vault.getAbstractFileByPath(${JSON.stringify(NOTE)})
      if (f) await app.vault.delete(f)
      const saved = ${JSON.stringify(desktop)}
      app.vault.setConfig('readableLineLength', saved.readable)
      if (!saved.panels[0]) app.workspace.leftSplit.expand()
      if (!saved.panels[1]) app.workspace.rightSplit.expand()
      return { ok: true }
    })()`)
    await setWindowSize(...desktop.size)
  })

  it('draws the diagram in reading view at the width of the note, instead of Obsidian', () => {
    const r = evalAsync<{
      error?: string
      pele?: boolean
      obsidians?: number
      frame?: { width: number; height: number }
      sizer?: number
      drawn?: { left: number; right: number }
      frameBox?: { left: number; right: number }
      sideways?: number
      shot?: string
    }>(
      `(async () => {
      ${PRELUDE}
      const leaf = await openNote('preview')
      const root = leaf.view.containerEl.querySelector('.markdown-preview-view')
      const canvas = await until(() => drawn(root))
      if (!canvas) return { error: 'no diagram drawn' }
      const svg = canvas.querySelector('svg')
      await wait(500)
      const frame = root.querySelector('.abele-mermaid__frame')
      const f = frame.getBoundingClientRect()
      const s = svg.getBoundingClientRect()
      return {
        obsidians: root.querySelectorAll('.mermaid, code.language-mermaid').length,
        pele: svg.classList.contains('pele'),
        frame: { width: Math.round(f.width), height: Math.round(f.height) },
        sizer: Math.round(root.querySelector('.markdown-preview-sizer').getBoundingClientRect().width),
        drawn: { left: Math.round(s.left), right: Math.round(s.right) },
        frameBox: { left: Math.round(f.left), right: Math.round(f.right) },
        sideways: root.scrollWidth - root.clientWidth,
        shot: await shoot('desktop-reading'),
      }
    })()`,
      90_000
    )
    expect(r.error).toBeUndefined()
    expect(r.pele).toBe(true)
    expect(r.obsidians).toBe(0)
    expect(r.frame!.width).toBeLessThanOrEqual(r.sizer!)
    // Fitted: the whole drawing is inside the frame.
    expect(r.drawn!.left).toBeGreaterThanOrEqual(r.frameBox!.left - 1)
    expect(r.drawn!.right).toBeLessThanOrEqual(r.frameBox!.right + 1)
    expect(r.frame!.height).toBeGreaterThanOrEqual(176)
    expect(r.frame!.height).toBeLessThanOrEqual(640)
    expect(r.sideways).toBe(0)
  })

  it('zooms with its buttons and fits the diagram again', () => {
    const r = evalAsync<{ error?: string; fit?: number; zoomed?: number; back?: number }>(
      `(async () => {
      ${PRELUDE}
      const leaf = await openNote('preview')
      // The note's editor is in the same pane, hidden, with a viewer of its own.
      const root = leaf.view.containerEl.querySelector('.markdown-preview-view')
      const canvas = await until(() => drawn(root))
      if (!canvas) return { error: 'no viewer' }
      const fit = scaleOf(canvas)
      root.querySelector('.abele-mermaid__zoom-in').click()
      root.querySelector('.abele-mermaid__zoom-in').click()
      const zoomed = scaleOf(canvas)
      root.querySelector('.abele-mermaid__reset').click()
      return { fit, zoomed, back: scaleOf(canvas) }
    })()`
    )
    expect(r.error).toBeUndefined()
    expect(r.zoomed).toBeCloseTo(r.fit! * 1.5625, 3)
    expect(r.back).toBeCloseTo(r.fit!, 5)
  })

  it('opens full screen, larger than in the note, and closes with Escape', () => {
    const r = evalAsync<{
      error?: string
      inNote?: number
      inNoteWidth?: number
      full?: { width: number; height: number; scale: number }
      shot?: string
      closed?: boolean
      frameless?: boolean
      underLights?: string[]
    }>(
      `(async () => {
      ${PRELUDE}
      const leaf = await openNote('preview')
      // The note's editor is in the same pane, hidden, with a viewer of its own.
      const root = leaf.view.containerEl.querySelector('.markdown-preview-view')
      const canvas = await until(() => drawn(root))
      if (!canvas) return { error: 'no viewer' }
      const inNote = scaleOf(canvas)
      const inNoteWidth = root.querySelector('.abele-mermaid__frame').getBoundingClientRect().width
      root.querySelector('.abele-mermaid__fullscreen').click()
      const modal = await until(() => document.querySelector('.modal.abele-modal_full'))
      if (!modal) return { error: 'no dialog' }
      const svg = await until(() => drawn(modal))
      if (!svg) return { error: 'nothing drawn full screen' }
      await wait(600)
      const frame = modal.querySelector('.abele-mermaid__frame').getBoundingClientRect()
      const full = { width: Math.round(frame.width), height: Math.round(frame.height),
        scale: scaleOf(modal.querySelector('.abele-mermaid__canvas')) }
      // A frameless macOS window draws its three lights over the dialog's top left corner: the
      // title's words and the close button stand clear of them (design check Р39).
      const b = document.body.classList
      const frameless = b.contains('mod-macos') && b.contains('is-hidden-frameless') && !b.contains('is-fullscreen')
      const underLights = []
      const title = modal.querySelector('.modal-title'), close = (${modalDismiss})(modal)
      const words = title && [...title.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim())
      const range = document.createRange()
      if (words) range.selectNodeContents(words)
      for (const [name, r] of [['title', words ? range.getBoundingClientRect() : null], ['close', close?.getBoundingClientRect()]])
        if (frameless && r && r.width && r.left < 78 && r.top < 38) underLights.push(name)
      const shot = await shoot('desktop-fullscreen')
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      const closed = !!(await until(() => !document.querySelector('.modal.abele-modal_full'), 5000))
      return { inNote, inNoteWidth, full, shot, closed, frameless, underLights }
    })()`,
      90_000
    )
    expect(r.error).toBeUndefined()
    expect(r.full!.height).toBeGreaterThan(300)
    expect(r.full!.width).toBeGreaterThan(r.inNoteWidth!)
    expect(r.full!.scale).toBeGreaterThan(r.inNote!)
    expect(r.underLights, `frameless window: ${r.frameless}`).toEqual([])
    expect(r.closed).toBe(true)
  })

  it('draws the diagram in Live Preview in place of Obsidian widget, and shows source to edit', () => {
    const r = evalAsync<{
      error?: string
      obsidians?: number
      ours?: number
      editing?: number
      shot?: string
    }>(
      `(async () => {
      ${PRELUDE}
      const leaf = await openNote('source')
      const view = leaf.view
      view.editor.setCursor({ line: 0, ch: 0 })
      const root = view.containerEl.querySelector('.cm-content')
      const svg = await until(() => root.querySelector('.abele-mermaid__canvas svg'))
      if (!svg) return { error: 'no diagram in Live Preview' }
      await wait(500)
      const obsidians = root.querySelectorAll('.cm-preview-code-block.cm-lang-mermaid, .mermaid').length
      const ours = root.querySelectorAll('.abele-mermaid').length
      const shot = await shoot('desktop-live-preview')
      root.querySelector('.abele-mermaid__controls_top [aria-label="Edit the diagram\\'s source"]')?.click()
      await wait(400)
      const editing = root.querySelectorAll('.abele-mermaid').length
      view.editor.setCursor({ line: 0, ch: 0 })
      return { obsidians, ours, editing, shot }
    })()`,
      90_000
    )
    expect(r.error).toBeUndefined()
    expect(r.obsidians).toBe(0)
    expect(r.ours).toBe(1)
    expect(r.editing).toBe(0)
  })

  it('opens a disabled diagram source widget for editing in Live Preview', () => {
    const result = evalAsync<{
      found: boolean
      cursorLine: number
      fenceLine: number
    }>(`(async () => {
      ${PRELUDE}
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const enabled = config.mermaidViewer
      try {
        config.mermaidViewer = false
        const leaf = await openNote('source')
        leaf.view.editor.setCursor({line:0,ch:0})
        app.workspace.trigger('post-processor-change')
        const code = await until(() => leaf.view.containerEl.querySelector('.abele-mermaid-host_editor pre > code.language-text'))
        if (!code) return {found:false,cursorLine:-1,fenceLine:-2}
        code.scrollIntoView({block:'center'})
        code.dispatchEvent(new PointerEvent('click',{bubbles:true,pointerType:window.__e2eHost?'touch':'mouse',button:0}))
        await wait(100)
        const fenceLine = leaf.view.editor.getValue().split('\\n').findIndex(line => /^\\s*\`\`\`mermaid/.test(line))
        return {found:true,cursorLine:leaf.view.editor.getCursor().line,fenceLine}
      } finally {
        config.mermaidViewer = enabled
        app.workspace.trigger('post-processor-change')
      }
    })()`)
    expect(result.found).toBe(true)
    expect(result.cursorLine).toBe(result.fenceLine)
  })

  describe.skipIf(onPhone())('desktop diagram states', () => {
    diagramStateCases(false)
    diagramExportCases()
  })

  describe('on a phone', () => {
    let size: [number, number] = [0, 0]
    let phone: {
      full?: {
        error?: string
        dialog?: { left: number; right: number; top: number; bottom: number }
        frame?: { left: number; right: number; height: number }
        screen?: { width: number; height: number }
        closed?: boolean
      }
      error?: string
      isPhone?: boolean
      sideways?: number
      frame?: { left: number; right: number }
      screen?: number
      shot?: string
    } = {}

    beforeAll(async () => {
      size = windowSize()
      await reload(phoneEntry(PHONE.width, PHONE.height))
      // A hidden window hands back no frame after a reload until its size is nudged.
      await setWindowSize(PHONE.width + 2, PHONE.height + 2)
      await setWindowSize(PHONE.width, PHONE.height)
      phone = evalAsync(
        `(async () => {
        ${PRELUDE}
        const leaf = await openNote('preview')
        const root = leaf.view.containerEl.querySelector('.markdown-preview-view')
        const svg = await until(() => root.querySelector('.abele-mermaid__canvas svg'))
        if (!svg) return { error: 'no diagram on the phone' }
        await wait(800)
        const f = root.querySelector('.abele-mermaid__frame').getBoundingClientRect()
        return {
          isPhone: document.body.classList.contains('is-phone'),
          sideways: root.scrollWidth - root.clientWidth,
          frame: { left: Math.round(f.left), right: Math.round(f.right) },
          screen: window.innerWidth,
          shot: await shoot('phone-reading'),
          full: await (async () => {
            root.querySelector('.abele-mermaid__fullscreen').click()
            const modal = await until(() => document.querySelector('.modal.abele-modal_full'))
            if (!modal) return { error: 'no dialog' }
            if (!(await until(() => drawn(modal)))) return { error: 'nothing drawn full screen' }
            modal.style.transition = 'none'
            await wait(600)
            const m = modal.getBoundingClientRect()
            const f = modal.querySelector('.abele-mermaid__frame').getBoundingClientRect()
            const report = {
              dialog: { left: Math.round(m.left), right: Math.round(m.right), top: Math.round(m.top), bottom: Math.round(m.bottom) },
              frame: { left: Math.round(f.left), right: Math.round(f.right), height: Math.round(f.height) },
              screen: { width: window.innerWidth, height: window.innerHeight },
              shot: await shoot('phone-fullscreen'),
            }
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            report.closed = !!(await until(() => !document.querySelector('.modal.abele-modal_full'), 5000))
            return report
          })(),
        }
      })()`,
        90_000
      )
      console.info(`\n  ${JSON.stringify(phone)}\n`)
    }, 300_000)

    afterAll(async () => {
      if (size[0]) await setWindowSize(size[0], size[1])
      await reload('app.emulateMobile(false)')
    }, 180_000)

    diagramStateCases(true)
    if (onPhone()) diagramExportCases()

    it('fits the screen and nothing scrolls sideways', () => {
      expect(phone.error).toBeUndefined()
      expect(phone.isPhone).toBe(true)
      expect(phone.sideways).toBe(0)
      expect(phone.frame!.left).toBeGreaterThanOrEqual(0)
      expect(phone.frame!.right).toBeLessThanOrEqual(phone.screen!)
    })

    it('opens full screen as the whole sheet, and closes again', () => {
      const full = phone.full!
      expect(full.error).toBeUndefined()
      expect(full.dialog!.left).toBeGreaterThanOrEqual(0)
      expect(full.dialog!.right).toBeLessThanOrEqual(full.screen!.width)
      expect(full.dialog!.bottom).toBeLessThanOrEqual(full.screen!.height + 1)
      expect(full.frame!.right).toBeLessThanOrEqual(full.screen!.width)
      // Most of the screen goes to the diagram.
      expect(full.frame!.height).toBeGreaterThan(full.screen!.height / 2)
      expect(full.closed).toBe(true)
    })
  })
})
