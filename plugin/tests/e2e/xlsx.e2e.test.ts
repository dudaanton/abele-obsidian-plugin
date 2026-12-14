import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sampleRows, sampleXlsx } from '../fixtures/xlsx/sampleXlsx'
import { evalAsync } from './helpers/githubLive'
import {
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { WAIT_PRELUDE } from './helpers/wait'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'

targets('desktop', 'phone')
const PATH = 'sample-workbook-e2e.xlsx'
const bytes = Buffer.from(sampleXlsx()).toString('base64')
// Native panning needs real overflow regardless of the phone's current viewport width.
const panBytes = Buffer.from(
  sampleXlsx(sampleRows + '<row r="7"><c r="Z7"><v>1</v></c></row>')
).toString('base64')
const SHOTS = shotDir('abele-workbook')
const LARGE = 'sample-workbook-large-e2e.xlsx'
const large = Buffer.from(
  sampleXlsx(
    Array.from(
      { length: 10000 },
      (_, i) => `<row r="${(i + 1) * 10}"><c r="A${(i + 1) * 10}"><v>${i + 1}</v></c></row>`
    ).join('')
  )
).toString('base64')
const available = isObsidianRunning() && hasTestApi()
describe.skipIf(!available)('workbook view', () => {
  let size: [number, number] = [0, 0]
  let sidebars: [boolean, boolean] = [true, true]
  beforeAll(() => {
    if (!onPhone()) {
      size = evalJson("require('@electron/remote').getCurrentWindow().getContentSize()")
      sidebars = evalJson('[app.workspace.leftSplit.collapsed,app.workspace.rightSplit.collapsed]')
      evalRaw('app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()')
    }
    evalAsync(
      `(async()=>{const path=${JSON.stringify(PATH)};const old=app.vault.getAbstractFileByPath(path);if(old) await app.vault.delete(old);await app.vault.createBinary(path,Uint8Array.from(atob(${JSON.stringify(bytes)}),c=>c.charCodeAt(0)).buffer);return true})()`
    )
  })
  afterAll(async () => {
    evalRaw(
      `(() => { for (const leaf of app.workspace.getLeavesOfType('abele-workbook')) if (leaf.view.file?.path === ${JSON.stringify(PATH)}) leaf.detach(); return true })()`
    )
    if (!onPhone()) {
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
      )
      await reloadApp('app.emulateMobile(false)')
    }
    evalAsync(
      `(async()=>{for(const l of app.workspace.getLeavesOfType('abele-workbook')) if(l.view.file?.path===${JSON.stringify(PATH)})l.detach();const f=app.vault.getAbstractFileByPath(${JSON.stringify(PATH)});if(f)await app.vault.delete(f);const large=app.vault.getAbstractFileByPath(${JSON.stringify(LARGE)});if(large)await app.vault.delete(large);${onPhone() ? '' : `if(!${sidebars[0]})app.workspace.leftSplit.expand();if(!${sidebars[1]})app.workspace.rightSplit.expand();`}return true})()`
    )
  }, 120000)
  const probe = () =>
    evalAsync<{
      text: string
      over: boolean
      cells: number
      formula: string
      editing: boolean
      shot: string
    }>(`(async()=>{
    const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'abele-workbook',state:{file:${JSON.stringify(PATH)}},active:true});await app.workspace.revealLeaf(leaf)
    const root=leaf.view.contentEl;for(let i=0;i<150&&!root.querySelector('[data-cell="C1"]');i++)await new Promise(r=>setTimeout(r,100));if(!root.querySelector('[data-cell="C1"]'))throw Error('Workbook grid did not load')
    root.querySelector('[data-cell="C1"]').click();await new Promise(r=>setTimeout(r,100))
    const edge=root.getBoundingClientRect();const over=[...root.querySelectorAll('.abele-workbook-bar input,.abele-workbook-bar select,.abele-workbook-bar button')].some(el=>el.getBoundingClientRect().right>edge.right+1)
    const path=${JSON.stringify(SHOTS)}+'/workbook-'+(app.isMobile?'phone':'desktop')+'.png'
    if(window.__e2eHost)await window.__e2eHost.shot(path);else{const fs=require('fs');fs.mkdirSync(${JSON.stringify(SHOTS)},{recursive:true});fs.writeFileSync(path,(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG())}
    return {text:root.textContent,over,cells:root.querySelectorAll('[data-cell]').length,formula:root.querySelector('.abele-workbook-formula').textContent,editing:!!root.querySelector('.abele-workbook-edit,.abele-workbook-editor'),shot:path}
  })()`)
  it('opens cached values, merged cells, tabs and formulas', () => {
    const result = probe()
    expect(result.text).toContain('Sample heading')
    expect(result.formula).toContain('SUM(B1:B2)')
    expect(result.over).toBe(false)
    expect(result.cells).toBeLessThan(100)
    console.info(result.shot)
  })
  it('virtualizes a large sparse sheet and scrolls to its last stored row without blocking frames', () => {
    const result = evalAsync<{
      stored: number
      cells: number
      last: boolean
      frames: number
      maxGap: number
    }>(`(async()=>{
      const path=${JSON.stringify(LARGE)};const prior=app.vault.getAbstractFileByPath(path);if(prior)await app.vault.delete(prior)
      const file=await app.vault.createBinary(path,Uint8Array.from(atob(${JSON.stringify(large)}),c=>c.charCodeAt(0)).buffer)
      const leaf=(${createFixtureTab})(app.workspace);let handle=0,last=performance.now(),frames=0,maxGap=0,stopped=false
      const tick=at=>{if(stopped)return;frames++;maxGap=Math.max(maxGap,at-last);last=at;handle=requestAnimationFrame(tick)};handle=requestAnimationFrame(tick)
      try{
        await leaf.setViewState({type:'abele-workbook',state:{file:path},active:true});await app.workspace.revealLeaf(leaf)
        const root=leaf.view.contentEl;for(let i=0;i<150&&!root.querySelector('[data-cell="A1"]');i++)await new Promise(r=>setTimeout(r,100))
        const input=root.querySelector('[aria-label="Cell address"]');input.value='A100000';input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
        await new Promise(r=>setTimeout(r,200));const sheet=await leaf.view.workbook.sheet('Sample')
        return {stored:sheet.cells.size,cells:root.querySelectorAll('[data-cell]').length,last:root.querySelector('[data-cell="A100000"]')?.textContent==='10000',frames,maxGap}
      }finally{stopped=true;cancelAnimationFrame(handle);leaf.detach();await app.vault.delete(file)}
    })()`)
    expect(result.stored).toBe(10000)
    expect(result.cells).toBeLessThan(400)
    expect(result.last).toBe(true)
    expect(result.frames).toBeGreaterThan(1)
    expect(result.maxGap).toBeLessThan(500)
  })
  it('supports real finger panning and local pinch zoom on the phone without editing the file', async () => {
    if (!onPhone()) return
    const result = JSON.parse(
      await evalLong(
        `(async()=>{
      ${WAIT_PRELUDE}
      const path='sample-workbook-pan-e2e.xlsx'
      const prior=app.vault.getAbstractFileByPath(path);if(prior)await app.vault.delete(prior)
      const file=await app.vault.createBinary(path,Uint8Array.from(atob(${JSON.stringify(panBytes)}),c=>c.charCodeAt(0)).buffer)
      const leaf=(${createFixtureTab})(app.workspace)
      try {
      await leaf.setViewState({type:'abele-workbook',state:{file:path},active:true});await app.workspace.revealLeaf(leaf)
      const root=leaf.view.contentEl
      const v=await until(()=>{const el=root.querySelector('.abele-workbook-viewport');return root.querySelector('[data-cell="C1"]')&&el?.scrollWidth>el?.clientWidth&&el.clientWidth>150&&el})
      if(!v)throw Error('Pan sheet did not become visible with horizontal overflow')
      v.scrollLeft=0
      const r=v.getBoundingClientRect()
      const y=Math.min(r.bottom-80,r.top+80);await window.__e2eHost.swipe(r.right-30,y,r.left+70,y,{velocity:180})
      if(!await until(()=>v.scrollLeft>0))throw Error('Native swipe did not pan the workbook')
      const pan=v.scrollLeft
      await window.__e2eHost.pinch(1.4)
      if(!await until(()=>Number(root.querySelector('.abele-workbook-grid').dataset.zoom)>1.05))throw Error('Native pinch did not zoom the workbook')
      const zoom=Number(root.querySelector('.abele-workbook-grid').dataset.zoom)
      await window.__e2eHost.shot(${JSON.stringify(SHOTS)}+'/workbook-phone-zoomed.png')
      root.querySelector('[aria-label="Reset zoom"]').click();v.scrollLeft=0
      return {pan,zoom}
      }finally{leaf.detach();await app.vault.delete(file)}
    })()`,
        60_000
      )
    ) as { pan: number; zoom: number }
    expect(result.pan).toBeGreaterThan(0)
    expect(result.zoom).toBeGreaterThan(1.05)
    expect(result.zoom).toBeLessThanOrEqual(2.5)
  })
  it('fits the phone layout and offers no hand editing', async () => {
    if (!onPhone()) {
      evalRaw("require('@electron/remote').getCurrentWindow().setContentSize(390,844)")
      await reloadApp('app.emulateMobile(true)')
    }
    const result = probe()
    expect(result.over).toBe(false)
    expect(result.editing).toBe(false)
    expect(result.text).toContain('Sample heading')
    console.info(result.shot)
  }, 120000)
})
