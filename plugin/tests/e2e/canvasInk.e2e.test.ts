import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { driver, tap, swipe, screenshot } from './helpers/phone'
import { withNativeInput } from './helpers/nativeInput'
import { shotDir } from './helpers/shots'
import { canvasBackgroundGesture } from './helpers/canvasBackgroundGesture'
import { canvasChrome, openViewActionMenu } from './helpers/canvasChrome'
import { randomUUID } from 'node:crypto'
import { dismissOwnNotices } from './helpers/ownNotices'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const DIR = `Sample canvas ink ${randomUUID()}`,
  SHOTS = shotDir('canvas-ink')
const PRELUDE = `
  const path=${JSON.stringify(`${DIR}/sample.canvas`)}
  const view=()=>app.workspace.getLeavesOfType('abele-canvas').find(l=>l.view.file?.path===path)?.view
  const button=label=>view()?.contentEl.querySelector('[aria-label="'+label+'"]')
  const embed=()=>window.__canvasInk?.embedLeaf?.view.contentEl.querySelector(".abele-canvas-embed-picture")
  const read=async()=>JSON.parse(await app.vault.read(app.vault.getAbstractFileByPath(path)))
`
const run = <T>(body: string): T =>
  evalAsync<T>(
    `(async()=>{${PRELUDE}return JSON.stringify(await(async()=>{${body}})())})()`,
    120_000
  )
const until = async (expression: string) => {
  await expect.poll(() => run<boolean>(`return !!(${expression})`), { timeout: 20_000 }).toBe(true)
}
const saved = () =>
  until(
    "view()?.documentLease&&!view().documentLease.document.session.dirty&&!button('Undo canvas change').disabled"
  )
const input = async (from: number[], to = from) => {
  if (onPhone()) {
    if (from[0] === to[0] && from[1] === to[1]) tap(from[0], from[1])
    else swipe(from[0], from[1], to[0], to[1])
  } else
    await withNativeInput(() =>
      run(`
    const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
    try {
      await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x:${from[0]},y:${from[1]},button:'left',buttons:1,clickCount:1})
      for(let i=1;i<=12;i++){await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:${from[0]}+(${to[0] - from[0]})*i/12,y:${from[1]}+(${to[1] - from[1]})*i/12,button:'left',buttons:1});await new Promise(r=>setTimeout(r,16))}
      await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x:${to[0]},y:${to[1]},button:'left',buttons:0,clickCount:1})
    }finally{if(owned)cdp.detach()}return true
  `)
    )
}
const press = async (expression: string) => {
  const geometry = `const el=${expression};if(!el)return null;const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);if(!r.width||!r.height||r.top<0||r.bottom>innerHeight||!el.contains(document.elementFromPoint(x,y)))return null;return[x,y]`
  const why = `const el=${expression};if(!el)return 'missing';const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2),under=document.elementFromPoint(x,y);return JSON.stringify({rect:r.toJSON(),viewport:[innerWidth,innerHeight],hidden:el.closest('[hidden]')?.className??null,under:under?(under.className||under.tagName)+': '+(under.textContent??'').trim().slice(0,80):null,underRect:under?.getBoundingClientRect().toJSON(),waitingScripts:window.__abeleTest?.ScriptService?.getInstance().waitingScripts().map(s=>s.path)})`
  try {
    await expect.poll(() => run<number[] | null>(geometry), { timeout: 15_000 }).not.toBeNull()
  } catch (error) {
    // Name what stands where the finger would go, so a covered control explains itself.
    throw new Error(`Cannot press ${expression}: ${run<string>(why)}`, { cause: error })
  }
  await input(run<number[]>(geometry))
}
const chrome = canvasChrome({ run, press, until, at: (p) => input(p), phone: onPhone() })
/** Presses what does `label` on the canvas's tool bar, its column or the bar over the picked. */
const click = (label: string) => chrome.click(label)
const fit = async () => {
  await click('Fit diagram')
  // The first sweep can race the new tab's initial layout. A resize refits the camera and
  // cancels the active gesture, so wait for the viewer's actual fit and two stable frames.
  await expect
    .poll(
      () =>
        run<boolean>(`
    const v=view()?.viewer
    if(!v||v.animation||v.pendingFocus||!v.fitted||!v.stage.clientWidth||!v.stage.clientHeight)return false
    const w=v.stage.clientWidth,h=v.stage.clientHeight,c={...v.camera}
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    return !v.animation&&!v.pendingFocus&&v.stage.clientWidth===w&&v.stage.clientHeight===h&&
      v.camera.x===c.x&&v.camera.y===c.y&&v.camera.zoom===c.zoom
  `),
      { timeout: 20_000 }
    )
    .toBe(true)
}
const point = (node: boolean, corner = false): number[] =>
  run(`
  const v=view().viewer,c=v.camera,r=v.stage.getBoundingClientRect(),n=v.graph.nodes[0]
  return [Math.round(r.left+${node ? `(n.x+${corner ? 'n.width' : 'n.width*0.3'}-c.x)*c.zoom` : 'r.width*0.15'}),Math.round(r.top+${node ? `(n.y+${corner ? 'n.height' : 'n.height*0.6'}-c.y)*c.zoom` : 'r.height*0.85'})]
`)
const shot = (name: string) => {
  const path = `${SHOTS}/${name}.png`
  if (onPhone()) screenshot(path)
  else
    run(
      `const image=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(path)},image.toPNG());return true`
    )
}

describe.skipIf(!available)('canvas pen with real mouse and finger input', () => {
  beforeAll(
    () =>
      run(`
    if(app.vault.getAbstractFileByPath(${JSON.stringify(DIR)}))throw Error('Synthetic folder already exists')
    window.__canvasInk={layout:app.workspace.getLayout(),folder:app.vault.getConfig('attachmentFolderPath')}
    if(!${onPhone()}){app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()}
    await app.vault.createFolder(${JSON.stringify(DIR)});window.__canvasInk.owned=true
    app.vault.setConfig('attachmentFolderPath',${JSON.stringify(DIR)})
    await app.vault.create(${JSON.stringify(`${DIR}/sample-note.md`)},${JSON.stringify('# Sample note\n\nA linked note remains separate from its annotation.')})
    await app.vault.create(path,JSON.stringify({nodes:[{id:'note',type:'file',file:${JSON.stringify(`${DIR}/sample-note.md`)},x:0,y:0,width:400,height:220}],edges:[]}))
    const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'abele-canvas',state:{file:path},active:true});await app.workspace.revealLeaf(leaf);return true
  `),
    120_000
  )
  afterAll(() => {
    run(`
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    const state=window.__canvasInk,leaves=[];app.workspace.iterateAllLeaves(l=>{if(l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')}))leaves.push(l)})
    for(const leaf of leaves){leaf.view.documentLease?.document.discardDraft();leaf.detach()}
    if(state?.owned){const folder=app.vault.getAbstractFileByPath(${JSON.stringify(DIR)});if(folder)await app.vault.delete(folder,true)}
    if(state){app.vault.setConfig('attachmentFolderPath',state.folder);await app.workspace.changeLayout(state.layout)}
    delete window.__canvasInk;return true
  `)
    dismissOwnNotices('Saved whole canvas')
  }, 120_000)
  it('draws attached pen and background marker strokes, then undo/redo restores their exact samples', async () => {
    await until('view()?.editor')
    await click('Canvas drawing tools')
    await click('Draw with pen')
    await until('button("Draw with pen").getAttribute("aria-pressed")==="true"')
    await fit()
    const start = point(true)
    expect(
      run<boolean>(`const v=view().viewer,r=v.stage.getBoundingClientRect(),hit=document.elementFromPoint(${start[0]},${start[1]}),n=v.graph.nodes[0],c=v.camera;
      const x=(${start[0]}-r.left)/c.zoom+c.x,y=(${start[1]}-r.top)/c.zoom+c.y;
      return v.stage.contains(hit)&&x>n.x&&x<n.x+n.width&&y>n.y&&y<n.y+n.height`),
      'Pen starts on the stage inside its attachment'
    ).toBe(true)
    await input(start, [start[0] + 50, start[1] + 8])
    await until('(await read()).nodes[0].abele?.ink?.length===1')
    await saved()
    const attached = run<{ version: number; tool: string; frame: unknown; points: number[] }[]>(
      'return (await read()).nodes[0].abele.ink'
    )
    expect(attached).toHaveLength(1)
    expect(attached[0]).toMatchObject({
      version: 1,
      tool: 'pen',
      frame: { width: 400, height: 220 },
    })
    expect(attached[0].points.length).toBeGreaterThan(6)
    // The foreground plane must really be above live note cards, not hidden behind them.
    expect(
      run<boolean>(
        `const v=view().viewer,p=point=>{const c=v.camera;return[(point[0]+v.graph.nodes[0].x-c.x)*c.zoom,(point[1]+v.graph.nodes[0].y-c.y)*c.zoom]};const xy=p(${JSON.stringify(attached[0].points)}),surface=v.inkCanvas,ratio=surface.width/v.stage.clientWidth,ctx=surface.getContext('2d');return ctx.getImageData(Math.round(xy[0]*ratio),Math.round(xy[1]*ratio),1,1).data[3]>0 && +getComputedStyle(surface).zIndex>(parseFloat(getComputedStyle(v.stage.querySelector('.abele-canvas-cards')).zIndex)||0)`
      )
    ).toBe(true)
    shot('attached-pen')
    await click('Draw with marker')
    await until('button("Draw with marker").getAttribute("aria-pressed")==="true"')
    const [background, end] = run<number[][]>(`const v=view().viewer;
      return (${canvasBackgroundGesture.toString()})(v.stage.getBoundingClientRect(),v.camera,v.graph.nodes,55,-8,[...view().contentEl.querySelectorAll('.abele-canvas-chrome__tools,.abele-canvas-chrome__view,.abele-canvas-chrome__picked,.abele-canvas-chrome__state')].map(e=>e.getBoundingClientRect()))`)
    expect(
      run<boolean>(
        `return [${JSON.stringify(background)},${JSON.stringify(end)}].every(([x,y])=>view().viewer.stage.contains(document.elementFromPoint(x,y)))`
      ),
      'Background stroke is hittable outside all cards'
    ).toBe(true)
    await input(background, end)
    await until('(await read()).abele?.ink?.length===1')
    await saved()
    expect(run<{ tool: string }[]>('return (await read()).abele.ink')[0].tool).toBe('marker')
    const source = run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')
    await click('Undo canvas change')
    await saved()
    expect(run<unknown>('return (await read()).abele?.ink??null')).toBeNull()
    await click('Redo canvas change')
    await saved()
    expect(run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')).toBe(
      source
    )
    shot('mixed-ink')
  }, 120_000)
  it('moves and resizes the note without rewriting attached samples or moving background ink', async () => {
    const before = run<{ nodes: { abele: unknown }[]; abele: unknown }>('return await read()')
    await click('Canvas drawing tools')
    await fit()
    const start = point(true)
    await input(start, [start[0] + 22, start[1] + 16])
    await saved()
    const corner = point(true, true)
    await input(corner, [corner[0] + 18, corner[1] - 12])
    await saved()
    const after = run<typeof before>('return await read()')
    expect(after.nodes[0].abele).toEqual(before.nodes[0].abele)
    expect(after.abele).toEqual(before.abele)
    expect(
      run<boolean>(
        'const n=(await read()).nodes[0];return n.x!==0&&n.y!==0&&n.width!==400&&n.height!==220'
      )
    ).toBe(true)
    shot('annotation-follows-note')
  }, 120_000)
  it('interrupts drawing with a pinch without adding an accidental stroke', async () => {
    await click('Canvas drawing tools')
    await click('Draw with pen')
    await until('button("Draw with pen").getAttribute("aria-pressed")==="true"')
    await fit()
    const before = run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')
    if (onPhone()) driver(['pinch', '1.3'])
    else
      await withNativeInput(() =>
        run(`
      const v=view().viewer,r=v.stage.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2)
      const events=[],record=e=>events.push({type:e.type,id:e.pointerId,kind:e.pointerType,x:e.clientX,y:e.clientY})
      for(const type of ['pointerdown','pointerup','pointercancel'])v.stage.addEventListener(type,record,true)
      if(![x-60,x+60].every(px=>v.stage.contains(document.elementFromPoint(px,y))))throw Error('Pinch contacts are not both on the canvas stage')
      const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
      try{
        const a={id:1,x:x-30,y},b={id:2,x:x+30,y}
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[a]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...a,x:x-35}]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...a,x:x-35},b]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...a,x:x-60},{...b,x:x+60}]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      }finally{
        if(owned)cdp.detach()
        for(const type of ['pointerdown','pointerup','pointercancel'])v.stage.removeEventListener(type,record,true)
        console.info('Canvas pinch delivery',JSON.stringify(events))
        window.__canvasInk.pinchEvents=events
      }return true
    `)
      )
    if (!onPhone())
      expect(
        run<number>(
          `return new Set(window.__canvasInk.pinchEvents.filter(e=>e.type==='pointerdown'&&e.kind==='touch').map(e=>e.id)).size`
        ),
        'Two native touch contacts reached the stage'
      ).toBe(2)
    expect(run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')).toBe(
      before
    )
    expect(run<boolean>('return view().documentLease.document.session.dirty')).toBe(false)
    await click('Canvas drawing tools')
  }, 120_000)
  it('reopens the saved scene, exports ink and displays the identical mixed picture in a note embed', async () => {
    run(
      `const leaf=view().leaf;await leaf.setViewState({type:'empty'});await leaf.setViewState({type:'abele-canvas',state:{file:path},active:true});await app.workspace.revealLeaf(leaf);return true`
    )
    await until('view()?.editor')
    await fit()
    expect(
      run<number>('return (await read()).nodes[0].abele.ink.length+(await read()).abele.ink.length')
    ).toBe(2)
    await (
      await openViewActionMenu(
        { run, press, until, phone: onPhone() },
        'Export diagram picture',
        `view().containerEl.querySelector('[aria-label="Export diagram picture"]')`,
        'Export whole canvas as PNG',
        '!!view()?.containerEl.isConnected && view() === app.workspace.activeLeaf?.view'
      )
    )()
    await until('view().lastExport?.extension==="png"&&!view().exportController')
    const exported = run<string>('return view().lastExport.path')
    run(
      `const scope=new window.__abeleTest.ScopeResolver();scope.setFullVaultAccess(true);const tools=Object.fromEntries(window.__abeleTest.createAgentTools().map(t=>[t.name,t]));await tools.canvas_export.execute('sample-export',{path,output:${JSON.stringify(`${DIR}/sample-export.png`)},format:'png'},undefined,{scope,interactive:true});await tools.canvas_export.execute('sample-picture',{path,output:${JSON.stringify(`${DIR}/sample-picture.png`)},format:'png',maxSide:1600},undefined,{scope,interactive:true});return true`
    )
    expect(
      run<boolean>(
        `const a=await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(exported)})),b=await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(`${DIR}/sample-export.png`)}));return a.byteLength===b.byteLength&&new Uint8Array(a).every((v,i)=>v===new Uint8Array(b)[i])`
      )
    ).toBe(true)
    run(
      `const note=await app.vault.create(${JSON.stringify(`${DIR}/sample-embed.md`)},${JSON.stringify(`![[${DIR}/sample.canvas]]`)});const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'markdown',state:{file:note.path,mode:'preview'},active:true});await app.workspace.revealLeaf(leaf);window.__canvasInk.embedLeaf=leaf;return true`
    )
    await until('embed()?.complete&&embed()?.naturalWidth>0')
    expect(
      run<boolean>(
        `const image=embed(),data=Uint8Array.from(atob(image.src.split(',')[1]),c=>c.charCodeAt(0)),bytes=new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(`${DIR}/sample-picture.png`)})));return data.length===bytes.length&&data.every((v,i)=>v===bytes[i])`
      )
    ).toBe(true)
    shot('saved-canvas-embed')
  }, 120_000)
})
