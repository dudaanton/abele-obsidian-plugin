import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
/** The host's own PDF renderer, including its post-processor promise barrier. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalRaw, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { evalAsync } from './helpers/githubLive'
import { shotDir } from './helpers/shots'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { BODY, DRAWING, EMBEDDED_DIAGRAM, MODEL, SLIDE_DIAGRAM } from './helpers/pdfExportFixture'
import { WAIT_PRELUDE } from './helpers/wait'
import {
  distinctEmbeddedPages,
  pdfImageBounds,
  samplePrintedPictures,
} from './helpers/pdfImageBounds'
import { buildPdfWithDistinctPages } from '../fixtures/books/pdfFixture'
import { sampleDocx } from '../fixtures/docx/sampleDocx'
import { sampleXlsx } from '../fixtures/xlsx/sampleXlsx'

const available = isObsidianRunning() && hasTestApi()
const FOLDER = 'Sample PDF export'
const CONTRAST_LABELS = [
  'Sample export',
  'Sample start',
  'Norton equivalent',
  'Sample stop',
  'sampleValue79',
  'Sample embedded Word body',
  'Sample chart',
  'Sample transient',
  'Sample wave surface',
  'Sample left column',
  'Sample row',
  'Sample static view',
  'sample-attachment.bin',
  'Sample workbook cell',
  'Sample column node',
  'Sample embedded node',
  'Sample slide node',
]
const CANVAS_LABELS = ['Sample canvas first', 'Sample canvas last']
const NOTE = `${FOLDER}/Sample export.md`
const SHOTS = shotDir('pdf-export')
const EMBED_PDF = Array.from(buildPdfWithDistinctPages())
const EMBED_WORD = Array.from(
  sampleDocx('<w:p><w:r><w:t>Sample embedded Word body</w:t></w:r></w:p>')
)
const EMBED_WORKBOOK = Array.from(
  sampleXlsx(
    '<row r="200"><c r="H200" t="inlineStr"><is><t>Sample workbook cell</t></is></c></row>'
  )
)
let owned = false
describe.skipIf(!available)('PDF export of rendered note content', () => {
  beforeAll(() => {
    evalAsync(String.raw`(async () => {
      const folder = ${JSON.stringify(FOLDER)}
      // Left by a run that was stopped; the folder's name is this file's alone.
      const left = app.vault.getAbstractFileByPath(folder)
      if (left) await app.vault.delete(left, true)
      await app.vault.createFolder(folder)
      try {
      await app.vault.createFolder(folder + '/Rows')
      for (let i=1; i<=65; i++) await app.vault.create(folder + '/Rows/Sample row ' + i + '.md', '---\nvalue: ' + i * 3 + '\ndate: ' + new Date(Date.UTC(2025, 0, i)).toISOString().split('T')[0] + '\ncoordinates: "' + (i === 1 ? "invalid" : (10+i) + ", " + (20+i)) + '"\n---\nSample record')
      const c = document.createElement('canvas'); c.width = 180; c.height = 100
      const g = c.getContext('2d')
      for (const [name, color] of [['sample-first.png', '#28784a'], ['sample-last.png', '#c85030']]) {
        g.fillStyle = color; g.fillRect(0, 0, 180, 100)
        g.fillStyle = '#ffffff'; g.fillRect(30, 25, 120, 50)
        await app.vault.createBinary(folder + '/' + name, Uint8Array.from(atob(c.toDataURL().split(',')[1]), ch => ch.charCodeAt(0)).buffer)
      }
      await app.vault.create(folder + '/sample-diagram.canvas', JSON.stringify({nodes:[
        {id:'sample-a',type:'text',text:'Sample canvas first',x:0,y:0,width:240,height:120},
        {id:'sample-b',type:'text',text:'Sample canvas last',x:320,y:0,width:240,height:120}
      ], edges:[{id:'sample-edge',fromNode:'sample-a',fromSide:'right',toNode:'sample-b',toSide:'left'}]}))
      await app.vault.create(${JSON.stringify(NOTE)}, ${JSON.stringify(BODY)})
      await app.vault.create(folder + '/sample-drawing.svg', ${JSON.stringify(DRAWING)})
      await app.vault.create(folder + '/sample-model.stl', ${JSON.stringify(MODEL)})
      await app.vault.createBinary(folder + '/sample-attachment.bin', Uint8Array.of(1, 2, 3).buffer)
      await app.vault.createBinary(folder + '/sample-pages.pdf', Uint8Array.from(${JSON.stringify(EMBED_PDF)}).buffer)
      await app.vault.createBinary(folder + '/sample-document.docx', Uint8Array.from(${JSON.stringify(EMBED_WORD)}).buffer)
      await app.vault.createBinary(folder + '/sample-workbook.xlsx', Uint8Array.from(${JSON.stringify(EMBED_WORKBOOK)}).buffer)
      await app.vault.create(folder + '/sample-embedded-diagram.md', ${JSON.stringify(EMBEDDED_DIAGRAM)})
      await app.vault.create(folder + '/sample-slides.md', '---\ntype: presentation\n---\n::slide{layout=title}::\n\nSample first slide body\n\n---\n\n::slide{layout=content}::\n\nSample second slide body\n\n' + ${JSON.stringify(SLIDE_DIAGRAM)})
      await app.vault.create(folder + '/Sample backlink.md', '---\ndescription: Sample backlink description\n---\n[[Sample export]]')
      await app.vault.create(folder + '/Sample task.md', '---\ntype: task\ngroups: ["[[Sample export]]"]\n---\nSample task title\n\nSample task description')
      await app.vault.create(folder + '/Sample log.md', '---\ntype: log\ngroups: ["[[Sample export]]"]\n---\nSample log excerpt')
      const file = app.vault.getFileByPath(${JSON.stringify(NOTE)})
      const leaf = (${createFixtureTab})(app.workspace); await leaf.openFile(file)
      ${WAIT_PRELUDE}
      // The tables and the header and footer are made from the index: every note has to be in it.
      await waitFor(() => {
        const notes = app.vault.getMarkdownFiles().filter(f => f.path.startsWith(folder + '/'))
        const cache = f => app.metadataCache.getFileCache(f)
        return {
          rows: notes.filter(f => f.path.startsWith(folder + '/Rows/') && cache(f)?.frontmatter?.coordinates).length,
          linked: !!app.metadataCache.resolvedLinks[folder + '/Sample backlink.md']?.[file.path],
          members: notes.filter(f => cache(f)?.frontmatter?.groups).length,
          drawn: !!leaf.view.printToPdf && leaf.view.file === file,
        }
      }, s => s.rows === 65 && s.linked && s.members === 2 && s.drawn, 'the notes to be indexed', 30000)
      return true
      } catch (error) {
        for (const leaf of app.workspace.getLeavesOfType('markdown')) if (leaf.view.file?.path.startsWith(folder + '/')) leaf.detach()
        const made = app.vault.getAbstractFileByPath(folder)
        if (made) await app.vault.delete(made, true)
        throw error
      }
    })()`)
    owned = true
  })

  afterAll(() => {
    if (!owned) return
    evalAsync(String.raw`(async () => {
      for (const leaf of app.workspace.getLeavesOfType('markdown'))
        if (leaf.view.file?.path.startsWith(${JSON.stringify(FOLDER + '/')})) leaf.detach()
      const folder = app.vault.getAbstractFileByPath(${JSON.stringify(FOLDER)})
      if (folder) await app.vault.delete(folder, true)
      return true
    })()`)
    owned = false
  })

  it.each([
    [false, false, false],
    [true, true, false],
    [true, true, true],
    [false, true, true],
  ] as const)(
    'exports all body blocks with header/footer=%s dark workspace=%s custom theme=%s',
    (include, darkWorkspace, customTheme) => {
      const result = evalAsync<{
        pages: number
        text: string
        diagrams: number
        circuitSvg: boolean
        gallery: number
        chrome: number
        ink: number[]
        whitePaper: boolean[]
        contrast: Record<string, number>
        headingAndMap: boolean
        headerAndRow: boolean
        baseHeadersWithRows: boolean[]
        controls: number
        colors: boolean[]
        tables: number[]
        drawing: boolean
        model: boolean
        physicsScene: boolean
        lectureDrawing: boolean
        lectureTextHeights: number[]
        pdfImagesDistinct: boolean
        attachmentLink: boolean
        embeddedPdfPages: string[][]
        baseChart: boolean
        slidePages: number[]
        tallDiagramPages: number[]
      }>(
        String.raw`(async () => {
      const obsidian = window.__abeleTest.rendering, remote = require('@electron/remote'), fs = require('fs')
      const config = window.__abeleTest.AbeleConfig.getInstance()
      const before = config.pdfIncludeHeaderFooter, dark = document.body.classList.contains('theme-dark')
      const lightWorkspace = document.body.classList.contains('theme-light')
      config.pdfIncludeHeaderFooter = ${include}
      document.body.toggleClass("theme-dark", ${darkWorkspace === true})
      document.body.toggleClass("theme-light", ${!darkWorkspace})
      let modal, owner, root, style
      try {
      const originalOpen = obsidian.Modal.prototype.open
      try {
        obsidian.Modal.prototype.open = function() { modal = this }
        const view = app.workspace.getLeavesOfType('markdown').find(leaf => leaf.view.file?.path === ${JSON.stringify(NOTE)})?.view
        if (!view?.printToPdf) throw new Error('Synthetic note has no host PDF export method')
        view.printToPdf()
      } finally { obsidian.Modal.prototype.open = originalOpen }
      if (!modal?.print) throw new Error('Host PDF renderer was not reached')
      owner = new obsidian.Component(); owner.load()
      root = document.body.createDiv('print')
      style = document.head.createEl('style')
      style.textContent = ${
        customTheme
          ? JSON.stringify(
              `body.theme-light, body.theme-dark { --background-primary:${include ? '#fff' : '#20202a'}; --background-secondary:#24242d; --text-normal:#171717; --text-muted:#111; --text-faint:#222; --link-color:#222; --code-background:#222; }`
            )
          : JSON.stringify('')
      }
      // Exercise both export-root states, including the light print document from a dark workspace.
      if (${customTheme === true && include === true}) {
        document.body.classList.remove("theme-dark")
        document.body.classList.add("theme-light")
      }
        const content = await modal.print(root, owner, false)
        // The host waits one additional layout interval before its native PDF call.
        await new Promise(resolve => setTimeout(resolve, 200))
        const diagrams = content.querySelectorAll('svg').length
        const circuitSvg = [...content.querySelectorAll('.abele-mermaid-host > svg')].some(svg =>
          [...svg.querySelectorAll('text')].some(label => label.textContent.includes('Norton equivalent')) &&
          [...svg.querySelectorAll('text')].some(label => label.textContent === '≡') &&
          [...svg.querySelectorAll('text')].some(label => label.textContent === 'N' &&
            Number(label.getAttribute('font-size')) === 15.12))
        if (content.querySelector('parsererror')) throw new Error('A chart contains invalid serialized SVG')
        const gallery = content.querySelectorAll('.abele-print-gallery img').length
        const chrome = content.querySelectorAll('.abele-print-chrome').length
        const tables = [...content.querySelectorAll('.abele-print-base')].map(table => table.querySelectorAll('tbody tr').length)
        const baseMap = content.querySelector(".abele-print-map:has(+ .abele-print-base)")
        const markerRows = [...(baseMap?.nextElementSibling?.querySelectorAll("tbody tr") ?? [])]
        const markerLabels = [...(baseMap?.querySelectorAll("svg text") ?? [])].map(node => node.textContent)
        const markerNumbers = markerRows.map(row => row.firstElementChild.textContent)
        if (!markerNumbers.includes("") || markerNumbers.filter(Boolean).join(",") !== markerLabels.join(","))
          throw new Error("Bases map markers do not identify their table rows")
        const picture = content.querySelector('.abele-drawing-embed img')
        const drawing = !!picture && picture.complete && picture.naturalWidth > 0
        const modelPicture = content.querySelector(".abele-print-model img")
        const scenePicture = content.querySelector(".abele-scene-picture")
        const physicsScene = !!scenePicture?.complete && scenePicture.naturalWidth > 200 &&
          content.querySelectorAll(".abele-scene-labels text").length >= 6
        const lecture = content.querySelector(".abele-lecture")
        const lectureDrawing = !!lecture &&
          lecture.querySelectorAll(".abele-lecture-plot svg path").length > 15 &&
          lecture.querySelectorAll(".abele-lecture-notes mjx-container").length === 5 &&
          !lecture.querySelector(".abele-scene-controls")
        const pdfPicture = content.querySelector(".abele-print-pdf-embed img")
        const aspect = (image) => image?.naturalWidth / image?.naturalHeight
        const modelAspect = aspect(modelPicture)
        const pdfAspect = aspect(pdfPicture)
        const pdfPixels = []
        let model = false
        const attachment = [...content.querySelectorAll('a.abele-print-attachment')].find(link =>
          link.textContent === 'sample-attachment.bin' &&
          link.getAttribute('href')?.endsWith('%2Fsample-attachment.bin'))
        const embeddedPdfPages = [...content.querySelectorAll('.abele-print-pdf-embed')].map(embed =>
          [...embed.querySelectorAll('img')].filter(img => img.complete && img.naturalWidth > 0).map(img => img.alt))
        const plot = content.querySelector('.abele-bases-echart')?.getBoundingClientRect()
        const baseChart = !!plot && plot.width > 200 && plot.height > 100
        const controls = [...content.querySelectorAll('button:not(.abele-image-thumbnail),input:not([type="checkbox"]),select,textarea')].filter(el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0).length
        const pdf = await remote.getCurrentWebContents().printToPDF({pageSize:'A4', printBackground:true})
        const prefix = ${JSON.stringify(SHOTS)} + '/chrome-${include ? 'on' : 'off'}${customTheme ? '-custom' : ''}'
        fs.mkdirSync(${JSON.stringify(SHOTS)}, {recursive:true}); fs.writeFileSync(prefix + '.pdf', pdf)
        fs.writeFileSync(prefix + '.html', content.outerHTML)
        const lib = await obsidian.loadPdfJs()
        const book = await lib.getDocument({data:new Uint8Array(pdf)}).promise
        let text = ''; let attachmentLink = false
        let headingAndMap = false; let headerAndRow = false
        const baseHeadersWithRows = []
        const pageTextRuns = []; const contrastSamples = []
        let lectureTextHeights = []
        const whitePaper = []; const contrast = {};
        const luma = (v) => { const s=v/255; return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4 }
        const contrastRatio = (area) => {
          const values = []
          for(let j=0;j<area.length;j+=4)
            values.push(0.2126*luma(area[j])+0.7152*luma(area[j+1])+0.0722*luma(area[j+2]))
          values.sort((a,b)=>a-b)
          const background = values[Math.floor(values.length*.8)]
          return background < .72 ? 0 : (background+.05)/(values[Math.floor(values.length*.02)]+.05)
        }
        // Canvas labels are baked into the PNG embedded by the PDF renderer.
        const canvasPicture = content.querySelector('.abele-canvas-embed-picture')
        if (canvasPicture?.naturalWidth) {
          const image = document.createElement('canvas')
          image.width = canvasPicture.naturalWidth
          image.height = canvasPicture.naturalHeight
          const painter = image.getContext('2d')
          painter.drawImage(canvasPicture, 0, 0);
          ${JSON.stringify(CANVAS_LABELS)}.forEach((label, index) => {
            const x = Math.floor(image.width * (index ? .59 : .065))
            const y = Math.floor(image.height * .25)
            contrast[label] = contrastRatio(painter.getImageData(
              x, y, Math.ceil(image.width * .26), Math.ceil(image.height * .15)
            ).data)
          })
        } const ink = []; const colors = [false, false]; const slidePages = []; const tallDiagramPages = []
        try {
          for (let i=1; i<=book.numPages; i++) {
            const page = await book.getPage(i), viewport = page.getViewport({scale:1.5})
            const items = (await page.getTextContent()).items
            const noteText = items.find(item => item.str?.includes('Sample drawing note'))
            const pointText = items.find(item => item.str?.trim() === 'M')
            if (noteText && pointText) {
              const scale = 800 / page.getViewport({scale: 1}).width
              lectureTextHeights = [pointText.height * scale, noteText.height * scale]
            }
            pageTextRuns.push({page: i, runs: items.filter(item => typeof item.str === "string")})
            const pageText = items.map(item => item.str || "").join(" ")
            text += pageText + '\n'
            const normalized = pageText.replace(/\s/g, "")
            const texts = items.map(item => item.str?.trim())
            headingAndMap ||= texts.includes("Base abele-map") && normalized.includes("Mapschematic")
            headerAndRow ||= normalized.includes("ItemValueSamplerow42")
            for (const match of normalized.matchAll(/namevaluedatecoordinates/g))
              baseHeadersWithRows.push(/^(?:\d+)?Samplerow/.test(normalized.slice(match.index + match[0].length)))

            if (attachment && pageText.replace(/\s/g, '').includes('sample-attachment.bin')) {
              const annotations = await page.getAnnotations()
              attachmentLink ||= annotations.some(annotation =>
                (annotation.unsafeUrl || annotation.url) === attachment.href)
            }
            for (const body of ['Sample first slide body', 'Sample second slide body']) {
              if (pageText.replace(/\s/g, '').includes(body.replace(/\s/g, ''))) slidePages.push(i)
            }
            for (const label of ['Sample tall start', 'Sample tall finish']) {
              if (pageText.replace(/\s/g, '').includes(label.replace(/\s/g, ''))) tallDiagramPages.push(i)
            }
            const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height
            const ctx = canvas.getContext('2d')
            await page.render({canvasContext:ctx,canvas,viewport}).promise
            const pictures = (${samplePrintedPictures})(canvas, viewport,
              (${pdfImageBounds})(await page.getOperatorList(), lib.OPS), modelAspect, pdfAspect)
            model ||= pictures.model
            pdfPixels.push(...pictures.pdfPixels)
            fs.writeFileSync(prefix + '-page-' + i + '.png', Buffer.from(canvas.toDataURL().split(',')[1], 'base64'))
            const rgb = (x,y,w,h) => ctx.getImageData(x,y,w,h).data
            whitePaper.push([0.075,0.925].every(x => [0.2,0.5,0.8].every(y =>
              rgb(Math.floor(canvas.width*x),Math.floor(canvas.height*y),3,3)
                .every((v,k) => k%4===3 || v>=250))))
            const targets = ${JSON.stringify(CONTRAST_LABELS)}
            // PDF text can split a single visual label across several positioned runs.
            let offset = 0
            const runs = items.filter(item => item.str?.trim()).map(item => {
              const start = offset
              offset += item.str.replace(/\s/g, '').length
              return {item, start, end: offset}
            })
            const matches = targets.flatMap(label => [...normalized.matchAll(
              new RegExp(label.replace(/\s/g, '').replace(/[.]/g, '[.]'), 'g')
            )].flatMap(match => runs.filter(run =>
              run.end > match.index && run.start < match.index + match[0].length
            ).map(run => ({sample: label, item: run.item}))))
            for (const {sample, item} of matches) {
              const [x,y] = viewport.convertToViewportPoint(item.transform[4],item.transform[5])
              const left = Math.max(0, Math.floor(x))
              const top = Math.max(0, Math.floor(y-item.height*viewport.scale))
              const w = Math.min(canvas.width-left, Math.ceil(item.width*viewport.scale))
              const h = Math.min(canvas.height-top, Math.ceil(item.height*viewport.scale)+2)
              if (w<1 || h<1) continue
              const ratio = contrastRatio(rgb(left,top,w,h))
              contrastSamples.push({page: i, label: sample, text: item.str, left, top, width: w, height: h, ratio})
              contrast[sample] = Math.min(contrast[sample] ?? Infinity, ratio)
            }
            const pixels = ctx.getImageData(0, Math.min(200, canvas.height-1), canvas.width, Math.max(1, canvas.height-200)).data
            let count = 0
            for (let p=0; p<pixels.length; p+=4) {
              if (pixels[p]<220 || pixels[p+1]<220 || pixels[p+2]<220) count++
              if (Math.abs(pixels[p]-40)<5 && Math.abs(pixels[p+1]-120)<5 && Math.abs(pixels[p+2]-74)<5) colors[0] = true
              if (Math.abs(pixels[p]-200)<5 && Math.abs(pixels[p+1]-80)<5 && Math.abs(pixels[p+2]-48)<5) colors[1] = true
            }
            ink.push(count)
            canvas.width = canvas.height = 0
          }
          fs.writeFileSync(prefix + "-contrast.json", JSON.stringify({
            missing: [...${JSON.stringify(CONTRAST_LABELS)}, ...${JSON.stringify(CANVAS_LABELS)}]
              .filter(label => contrast[label] === undefined),
            contrast, samples: contrastSamples, pages: pageTextRuns
          }, null, 2))
          const pdfImagesDistinct = (${distinctEmbeddedPages})(pdfPixels)
          return {pdfImagesDistinct,pages:book.numPages,text,diagrams,circuitSvg,gallery,chrome,ink,whitePaper,contrast,headingAndMap,headerAndRow,baseHeadersWithRows,controls,colors,tables,drawing,model,physicsScene,lectureDrawing,lectureTextHeights,attachmentLink,embeddedPdfPages,baseChart,slidePages,tallDiagramPages}
        } finally { await book.destroy() }
      } finally {
        root?.remove(); style?.remove(); owner?.unload()
        config.pdfIncludeHeaderFooter = before
        document.body.toggleClass('theme-dark', dark); document.body.toggleClass('theme-light', lightWorkspace)
      }
    })()`,
        150_000
      )
      expect(result.pages).toBeGreaterThanOrEqual(10)
      expect(result.diagrams).toBeGreaterThanOrEqual(3)
      expect(result.circuitSvg).toBe(true)
      expect(result.gallery).toBe(12)
      expect(result.chrome).toBe(include ? 2 : 0)
      expect(result.controls).toBe(0)
      expect(result.colors).toEqual([true, true])
      expect(result.tables).toEqual([65, 65, 65, 65])
      expect(result.drawing).toBe(true)
      expect(result.model).toBe(true)
      expect(result.physicsScene).toBe(true)
      expect(result.lectureDrawing).toBe(true)
      expect(result.lectureTextHeights).toHaveLength(2)
      const [labelHeight, noteHeight] = result.lectureTextHeights
      expect(labelHeight).toBeGreaterThanOrEqual(13)
      expect(labelHeight).toBeLessThanOrEqual(16)
      expect(labelHeight / noteHeight).toBeGreaterThanOrEqual(0.85)
      expect(labelHeight / noteHeight).toBeLessThanOrEqual(1.2)
      expect(result.pdfImagesDistinct).toBe(true)
      expect(result.attachmentLink).toBe(true)
      expect(result.embeddedPdfPages).toEqual([
        ['sample-pages.pdf #1', 'sample-pages.pdf #2'],
        ['sample-pages.pdf #2'],
      ])
      expect(result.baseChart).toBe(true)
      expect(result.slidePages).toHaveLength(2)
      expect(result.slidePages[0]).toBe(result.slidePages[1])
      expect(result.tallDiagramPages).toHaveLength(2)
      expect(result.tallDiagramPages[0]).toBeLessThan(result.tallDiagramPages[1])
      for (const text of [
        'Sample start',
        'Sample finish',
        'Norton equivalent',
        'Sample column node',
        'Sample embedded node',
        'Sample slide node',
        'sample-model.stl',
        'sample-attachment.bin',
        'Sample embedded Word body',
        'Sample workbook cell',
        'Sample chart',
        'Sample transient',
        'Sample wave surface',
        'Magnetic field on the axis of a current loop',
        'First picture',
        'Last picture',
        'Sample stop',
        'Sample destination',
        'Sample map point 60',
        'Sample left column',
        'Sample right column',
        'Sample row',
        'Sample static view',
        'Sample message body',
        'sampleValue',
        'sampleValue79',
        'Sample row 65',
        'Sample first slide body',
        'Sample second slide body',
      ])
        expect(result.text.replace(/\s/g, '')).toContain(text.replace(/\s/g, ''))
      expect(result.text.replace(/\s/g, '').match(/Samplerow65/g)?.length).toBe(4)
      if (include) {
        expect(result.text).toContain('Sample backlink')
        expect(result.text).toContain('Sample task title')
        expect(result.text).toContain('Sample log excerpt')
      } else expect(result.text).not.toContain('Sample backlink')
      expect(result.headingAndMap).toBe(true)
      expect(result.text.replace(/\s/g, '')).not.toContain('Samplerow1:11,21')
      expect(result.headerAndRow).toBe(true)
      expect(result.baseHeadersWithRows.length).toBeGreaterThan(0)
      expect(result.baseHeadersWithRows.every(Boolean)).toBe(true)
      expect(result.whitePaper).toHaveLength(result.pages)
      expect(result.whitePaper.every(Boolean)).toBe(true)
      const labels = [...CONTRAST_LABELS, ...CANVAS_LABELS]
      const missing = labels.filter((label) => result.contrast[label] === undefined)
      expect(missing, 'Missing PDF contrast labels ' + missing.join(', ')).toEqual([])
      for (const label of labels) {
        const defaultLightLink = !darkWorkspace && !customTheme && label === 'sample-attachment.bin'
        expect(result.contrast[label], label).toBeGreaterThanOrEqual(defaultLightLink ? 4 : 4.5)
      }
      expect(result.ink.filter((count) => count > 100).length).toBeGreaterThanOrEqual(10)
    }
  )

  it.each([false, true])('preserves gallery print geometry on phone=%s', async (phone) => {
    const probe = async () => {
      const result = evalAsync<{
        loaded: boolean
        layouts: string[]
        stacked: boolean[]
        grid: boolean
        masonry: string
      }>(String.raw`(async () => {
        const api = window.__abeleTest.rendering
        let modal, root, owner
        // Phone emulation reloads the workspace, so the fixture tab must be restored.
        let leaf = app.workspace.getLeavesOfType('markdown').find(leaf => leaf.view.file?.path === ${JSON.stringify(NOTE)})
        if (!leaf) {
          leaf = (${createFixtureTab})(app.workspace)
          await leaf.openFile(app.vault.getFileByPath(${JSON.stringify(NOTE)}))
        }
        const open = api.Modal.prototype.open
        try {
          api.Modal.prototype.open = function() { modal = this }
          leaf.view.printToPdf()
        } finally { api.Modal.prototype.open = open }
        try {
          owner = new api.Component(); owner.load()
          root = document.body.createDiv('print')
          root.style.cssText = 'position:fixed;inset:0;z-index:99999;overflow:auto;background:var(--background-primary);padding:16px'
          const content = await modal.print(root, owner, false)
          const galleries = [...content.querySelectorAll('.abele-print-gallery')]
          const boxes = gallery => [...gallery.querySelectorAll('img')].map(img => img.getBoundingClientRect())
          const loaded = galleries.every(g => g.querySelectorAll('img').length === 3 && [...g.querySelectorAll('img')].every(img => img.complete && img.naturalWidth > 0))
          const layouts = galleries.map(g => g.dataset.layout)
          const stacked = galleries.slice(2).map(g => { const b = boxes(g); return b.slice(1).every((r,i) => r.top >= b[i].bottom && Math.abs(r.left-b[i].left) < 1) })
          const b = boxes(galleries[0])
          const grid = b[1].left > b[0].left && Math.abs(b[1].top-b[0].top) < 1
          const masonry = getComputedStyle(galleries[1].firstElementChild).columnCount
          const remote = require('@electron/remote'), fs = require('fs')
          fs.mkdirSync(${JSON.stringify(SHOTS)}, {recursive:true})
          for (const gallery of galleries) {
            gallery.scrollIntoView()
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            fs.writeFileSync(${JSON.stringify(SHOTS)} + '/gallery-${phone ? 'phone' : 'desktop'}-' + gallery.dataset.layout + '.png', (await remote.getCurrentWebContents().capturePage()).toPNG())
          }
          return {loaded, layouts, stacked, grid, masonry}
        } finally { root?.remove(); owner?.unload() }
      })()`)
      expect(result.loaded).toBe(true)
      expect(result.layouts).toEqual(['grid', 'masonry', 'column', 'slider'])
      expect(result.stacked).toEqual([true, true])
      expect(result.grid).toBe(true)
      expect(Number(result.masonry)).toBeGreaterThanOrEqual(2)
    }
    if (phone) await withEmulatedPhone(probe)
    else await probe()
  })

  it('shows the PDF preference in desktop and phone settings', async () => {
    const shot = (name: string) =>
      evalAsync(String.raw`(async () => {
      ${WAIT_PRELUDE}
      app.setting.open(); app.setting.openTabById('abele')
      const tab = await until(() => app.setting.activeTab?.id === 'abele' && app.setting.activeTab.containerEl.querySelector('[data-tab-id="other"]'))
      if (!tab) throw new Error('The settings did not open on their tabs')
      const root = app.setting.activeTab.containerEl
      tab.click()
      const row = await until(() => [...root.querySelectorAll('.setting-item')].find(el => el.textContent.includes('Include Abele header and footer')))
      if (!row) throw new Error('PDF preference is missing')
      let last = ''
      if (!await until(() => {
        row.scrollIntoView({block:'center'})
        const box = row.getBoundingClientRect(), now = JSON.stringify([box.top, box.left, box.width])
        const still = box.height > 0 && now === last
        last = now
        return still
      })) throw new Error('PDF preference did not come to rest on screen')
      const remote = require('@electron/remote')
      const settingsWindow = remote.BrowserWindow.getAllWindows().find(w => w.getTitle().startsWith('Settings - ' + app.vault.getName() + ' - ')) || remote.getCurrentWindow()
      require('fs').writeFileSync(${JSON.stringify(SHOTS)} + '/settings-${name}.png', (await settingsWindow.webContents.capturePage()).toPNG())
      return !!row.querySelector('input, .checkbox-container, [role="switch"]')
    })()`)
    try {
      expect(shot('desktop')).toBe(true)
      await withEmulatedPhone(async () => {
        expect(shot('phone')).toBe(true)
      })
    } finally {
      evalRaw('app.setting.close()')
    }
  })
})
