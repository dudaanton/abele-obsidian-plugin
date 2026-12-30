import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { driver, tap, swipe, screenshot } from './helpers/phone'
import { withNativeInput } from './helpers/nativeInput'
import { shotDir } from './helpers/shots'
import { canvasChrome } from './helpers/canvasChrome'
import { geometrySteps, waitForGeometry } from './helpers/canvasGeometryProbe'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const DIR = 'Sample canvas geometry'
const SHOTS = shotDir('canvas-geometry')
const PRELUDE = `
  const path=${JSON.stringify(`${DIR}/sample.canvas`)}
  const view=()=>app.workspace.getLeavesOfType('abele-canvas').find(l=>l.view.file?.path===path)?.view
  const button=label=>view()?.contentEl.querySelector('[aria-label="'+label+'"]')
  const read=async()=>JSON.parse(await app.vault.read(app.vault.getAbstractFileByPath(path)))
`
let observed: unknown = { phase: 'not started' }
const steps = geometrySteps(() => observed)
const STATE = `
  const geometryState=()=>{
    const v=view(),d=v?.documentLease?.document,e=v?.editor,w=v?.viewer
    return {selection:w?[...w.selection]:[],camera:w?.camera,animation:w?.animation,
      stage:w?[w.stage.clientWidth,w.stage.clientHeight]:null,naming:e?.controls.naming(),
      tool:e?.controls.tool(),dirty:d?.session.dirty,busy:d?.session.busy,history:d?.session.history,
      error:d?.error,active:document.activeElement?.outerHTML?.slice(0,200),
      keyboard:getComputedStyle(document.body).getPropertyValue('--keyboard-height')}
  }
`
const run = <T>(body: string, label = steps.label()): T => {
  steps.assertActive()
  try {
    const result = evalAsync<{ value: T; state: unknown }>(
      `(async()=>{${PRELUDE}${STATE}
      try {const value=await(async()=>{${body}})();return JSON.stringify({value,state:geometryState()})}
      catch(error){throw Error(${JSON.stringify(label)}+': '+String(error)+'; observed '+JSON.stringify(geometryState()))}
    })()`,
      steps.budget()
    )
    observed = result.state
    return result.value
  } catch (error) {
    throw new Error(`Canvas geometry ${label}; last observed ${JSON.stringify(observed)}`, {
      cause: error,
    })
  }
}
const until = async (expression: string, label = expression) => {
  return steps.within(
    'wait: ' + label,
    () =>
      run(
        `return await (${waitForGeometry.toString()})(async()=>(${expression}),geometryState,${JSON.stringify(label)})`
      ),
    18_000
  )
}
const saved = (label = 'save settled', changed = 'true') =>
  until(
    `view()?.documentLease&&!view().documentLease.document.session.dirty&&!view().documentLease.document.session.busy&&!button('Undo canvas change').disabled&&(${changed})`,
    label
  )
const point = (id: string, corner = false): number[] =>
  run(`
  const v=view(), n=v.viewer.graph.nodes.find(n=>n.id===${JSON.stringify(id)}), c=v.viewer.camera, r=v.viewer.stage.getBoundingClientRect()
  return [Math.round(r.left+(n.x+${corner ? 'n.width' : 'n.width/2'}-c.x)*c.zoom),Math.round(r.top+(n.y+${corner ? 'n.height' : 'n.height/2'}-c.y)*c.zoom)]
`)
const input = async (from: number[], to = from) =>
  steps.within('native gesture ' + JSON.stringify({ from, to }), async () => {
    if (onPhone()) {
      // The driver presses screen coordinates. After a keyboard closes, iOS can
      // keep the visual viewport offset even though the layout coordinates are
      // unchanged, so convert both ends of the gesture.
      const [left, top] = run<number[]>(
        'return [visualViewport?.offsetLeft ?? 0, visualViewport?.offsetTop ?? 0]'
      )
      const start = [from[0] - left, from[1] - top]
      const end = [to[0] - left, to[1] - top]
      if (from[0] === to[0] && from[1] === to[1]) tap(start[0], start[1])
      else swipe(start[0], start[1], end[0], end[1])
    } else
      await withNativeInput(() =>
        run(`
    const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
    const deadline=Date.now()+${Math.max(1, steps.budget() - 1_000)}
    try {
      await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x:${from[0]},y:${from[1]},button:'left',buttons:1,clickCount:1})
      // Only a drag needs move samples; a toolbar click must not pay for six no-op moves.
      if(${from[0] !== to[0] || from[1] !== to[1]})for(let i=1;i<=6;i++) {
        if(Date.now()>=deadline)throw Error('Canvas native gesture move deadline')
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:${from[0]}+(${to[0] - from[0]})*i/6,y:${from[1]}+(${to[1] - from[1]})*i/6,button:'left',buttons:1});await new Promise(r=>setTimeout(r,30))}
    } finally {
      try {await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x:${to[0]},y:${to[1]},button:'left',buttons:0,clickCount:1})}
      finally {if(owned)cdp.detach()}
    }return true
  `)
      )
  })
/** A real press in the middle of what an expression finds, once it is on the screen. */
const press = async (expression: string) => {
  const at = `const el=${expression};if(!el)return null;const r=el.getBoundingClientRect();if(!r.width||!r.height)return null;return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]`
  const point = await steps.within('reachable control: ' + expression, () =>
    run<number[]>(
      `return await (${waitForGeometry.toString()})(()=>{${at}},geometryState,${JSON.stringify('reachable control: ' + expression)},15000,50,value=>[value[0],value[1]])`
    )
  )
  await input(point)
}
const chrome = canvasChrome({
  run,
  press,
  until: async (expression) => {
    await until(expression)
  },
  at: (p) => input(p),
  phone: onPhone(),
})
/** Presses what does `label` on the canvas's tool bar, its column or the bar over the picked. */
const click = (label: string) => steps.within('control: ' + label, () => chrome.click(label))
const changeHistory = async (direction: 'undo' | 'redo', label: string) => {
  const history = 'view().documentLease.document.session.history'
  const before = run<{ undo: number; redo: number }>(
    'return view().documentLease.document.session.history',
    `before ${direction} ${label}`
  )
  const undo = before.undo + (direction === 'undo' ? -1 : 1)
  const redo = before.redo + (direction === 'redo' ? -1 : 1)
  const control = direction === 'undo' ? 'Undo canvas change' : 'Redo canvas change'
  await steps.within(`${direction} ${label}: press control`, () => chrome.click(control))
  await saved(`${direction} ${label} saved`, `${history}.undo===${undo}&&${history}.redo===${redo}`)
}
const fit = () =>
  steps.within('fit camera', async () => {
    await click('Fit diagram')
    // The first sweep can race the new tab's initial layout. A resize refits the camera and
    // cancels the active gesture, so wait for the viewer's actual fit and two stable frames.
    await until(
      `(async()=>{
    const v=view()?.viewer
    if(!v||v.animation||v.pendingFocus||!v.fitted||!v.stage.clientWidth||!v.stage.clientHeight)return false
    const w=v.stage.clientWidth,h=v.stage.clientHeight,c={...v.camera}
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    return !v.animation&&!v.pendingFocus&&v.stage.clientWidth===w&&v.stage.clientHeight===h&&
      v.camera.x===c.x&&v.camera.y===c.y&&v.camera.zoom===c.zoom
  })()`,
      'stable fitted camera'
    )
  })
const shot = (name: string) => {
  const path = `${SHOTS}/${name}.png`
  if (onPhone()) screenshot(path)
  else
    run(
      `const image=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(path)},image.toPNG());return true`,
      'screenshot: ' + name
    )
}

describe.skipIf(!available)('canvas selection and geometry with real pointer input', () => {
  beforeAll(() => {
    run(`
      if(app.vault.getAbstractFileByPath(${JSON.stringify(DIR)}))throw Error('Synthetic folder already exists')
      window.__canvasGeometry={layout:app.workspace.getLayout()}
      await app.vault.createFolder(${JSON.stringify(DIR)});window.__canvasGeometry.owned=true
      await app.vault.create(${JSON.stringify(`${DIR}/sample-note.md`)},'A linked note with unchanged contents.')
      await app.vault.create(path,JSON.stringify({nodes:[
        {id:'note',type:'file',file:${JSON.stringify(`${DIR}/sample-note.md`)},x:0,y:0,width:240,height:160},
        {id:'alpha',type:'text',text:'First concept',x:320,y:0,width:240,height:160},
        {id:'beta',type:'text',text:'Second concept',x:0,y:240,width:240,height:160}
      ],edges:[{id:'flow',fromNode:'note',toNode:'alpha',label:'Connected'}]}))
      const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'abele-canvas',state:{file:path},active:true});await app.workspace.revealLeaf(leaf);return true
    `)
  }, 120_000)
  afterAll(() => {
    run(`
      const f=window.__canvasGeometry
      const leaves=[];app.workspace.iterateAllLeaves(l=>{if(l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')}))leaves.push(l)})
      for(const leaf of leaves){leaf.view.documentLease?.document.discardDraft();leaf.detach()}
      if(f?.owned){const folder=app.vault.getAbstractFileByPath(${JSON.stringify(DIR)});if(folder)await app.vault.delete(folder,true)}
      if(f?.layout)await app.workspace.changeLayout(f.layout)
      delete window.__canvasGeometry;return true
    `)
  }, 120_000)

  it('moves and resizes a note, keeping content and connected edges; one gesture is one undo', async () => {
    await until('view()?.editor')
    expect(
      run<boolean>(`const v=view().viewer,c=v.camera;return v.graph.nodes.every(n=>
      (n.x-c.x)*c.zoom>=0&&(n.y-c.y)*c.zoom>=0&&
      (n.x+n.width-c.x)*c.zoom<=v.stage.clientWidth&&
      (n.y+n.height-c.y)*c.zoom<=v.stage.clientHeight)`)
    ).toBe(true)
    await fit()
    const start = point('note'),
      zoom = run<number>('return view().viewer.camera.zoom')
    await input(start, [start[0] + 36, start[1] + 24])
    await saved()
    const moved = run<{ x: number; y: number }>(
      "return (await read()).nodes.find(n=>n.id==='note')"
    )
    expect(moved.x).toBeCloseTo(36 / zoom, 0)
    expect(moved.y).toBeCloseTo(24 / zoom, 0)
    expect(run<number>('return view().documentLease.document.session.history.undo')).toBe(1)
    const corner = point('note', true)
    await input(corner, [corner[0] + 24, corner[1] + 18])
    await saved()
    const result = run<{ width: number; height: number; note: string; edges: number }>(`
      const g=await read(),n=g.nodes.find(n=>n.id==='note')
      return {width:n.width,height:n.height,note:await app.vault.read(app.vault.getAbstractFileByPath(n.file)),edges:g.edges.length}
    `)
    expect(result.width).toBeCloseTo(240 + 24 / zoom, 0)
    expect(result.height).toBeCloseTo(160 + 18 / zoom, 0)
    expect(result.note).toBe('A linked note with unchanged contents.')
    expect(result.edges).toBe(1)
    shot('selected-note-resized')
    await click('Undo canvas change')
    await saved()
    expect(run<number>("return (await read()).nodes.find(n=>n.id==='note').width")).toBe(240)
    await click('Redo canvas change')
    await saved()
    expect(run<number>("return (await read()).nodes.find(n=>n.id==='note').width")).toBe(
      result.width
    )
  }, 120_000)

  it('groups three touch-selected cards, moves the group, ungroups and undoes human and agent changes', async () => {
    await fit()
    await click('Toggle multiple selection')
    await until('view().editor.multiple', 'multiple selection enabled')
    // Toggle the already-selected note off and on, then add the two other cards.
    await input(point('note'))
    await until('view().viewer.selection.size===0', 'note deselected')
    await input(point('note'))
    await until("view().viewer.selection.has('note')", 'note selected')
    await input(point('alpha'))
    await until("view().viewer.selection.has('alpha')", 'first card added')
    await input(point('beta'))
    await until("view().viewer.selection.has('beta')", 'second card added')
    expect(run<number>('return view().viewer.selection.size')).toBe(3)
    await click('Toggle multiple selection')
    await until('!view().editor.multiple', 'multiple selection disabled')
    await click('Group selected cards')
    await saved('new group saved')
    // A new frame asks for its name at once; a press on the canvas leaves it as it is.
    await until(`view().editor.controls.naming()`, 'frame name opened')
    if (onPhone()) {
      // The keyboard resizes the stage after naming starts. Choose the spot only once it settles.
      run(`let last=-1,still=0
        return await (${waitForGeometry.toString()})(()=>{
          const height=Math.round(view().viewer.stage.clientHeight)
          still=height===last?still+1:0;last=height
          return still>=4
        },geometryState,'frame naming keyboard layout',15000,250)`)
    }
    // This helper already returns a screen point above the keyboard.
    const emptySpot = await steps.within('finish frame name: reachable canvas', () =>
      chrome.verifiedEmptySpotInSight()
    )
    if (onPhone()) tap(emptySpot[0], emptySpot[1])
    else await input(emptySpot)
    // iOS keeps a contenteditable focused after a canvas touch. Finish the name
    // through the field's blur handler before measuring the next gesture.
    if (run<boolean>('return !!view().editor.controls.naming()'))
      run(
        'view().contentEl.querySelector(".abele-canvas-frame__label[contenteditable=true]")?.blur();return true'
      )
    await until(`!view().editor.controls.naming()`, 'frame name closed')
    if (onPhone())
      await until(
        `!document.activeElement?.matches('input, textarea, [contenteditable]') && !(parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height')) > 0)`,
        'keyboard dismissed before group drag'
      )
    const before = run<{ id: string; x: number; y: number }[]>(
      'return (await read()).nodes',
      'snapshot group before drag'
    )
    const group = before.find((n) => !['note', 'alpha', 'beta'].includes(n.id))!
    await fit()
    const coords = run<number[]>(
      `const label=view().contentEl.querySelector('.abele-canvas-frame__label[data-frame-id]'),r=label.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]`
    )
    // The frame's 40-unit padding is narrower than a touch connection target
    // once zoomed out. Its label is the deliberate drag handle.
    expect(
      run<boolean>(
        `const label=view().contentEl.querySelector('.abele-canvas-frame__label[data-frame-id]'),r=label.getBoundingClientRect();
         const e=document.elementFromPoint(Math.round(r.left+r.width/2),Math.round(r.top+r.height/2));
         return !!e?.closest('.abele-canvas-frame__label[data-frame-id]')`
      )
    ).toBe(true)
    const zoom = run<number>('return view().viewer.camera.zoom')
    run(`
      const v=view(),stage=v.viewer.stage,label=v.contentEl.querySelector('.abele-canvas-frame__label[data-frame-id]')
      const labelRect=label.getBoundingClientRect(),layout=[Math.round(labelRect.left+labelRect.width/2),Math.round(labelRect.top+labelRect.height/2)]
      const vv=visualViewport,screen=[layout[0]-(vv?.offsetLeft??0),layout[1]-(vv?.offsetTop??0)]
      const describe=el=>el instanceof Element?{
        tag:el.tagName.toLowerCase(),className:typeof el.className==='string'?el.className.slice(0,120):'',
        frame:el.closest('[data-frame-id]')?.getAttribute('data-frame-id')??null,
        card:el.closest('[data-node-id]')?.getAttribute('data-node-id')??null
      }:null
      const state=()=>{
        const viewer=v.viewer,input=v.editor.inputAdapter,g=viewer.gesture,edit=input.gesture,connection=input.connection
        return {
          selection:[...viewer.selection],camera:{...viewer.camera},pointers:viewer.pointers.size,
          viewer:g?{editing:g.editing,multi:g.multi,moved:g.moved,fingers:g.fingers,touch:g.touch}:null,
          editor:edit?{node:edit.node,box:edit.box,active:edit.active,additive:edit.additive,ids:[...edit.ids],ops:edit.ops}:null,
          connection:connection?{source:connection.source,id:connection.id,active:connection.active}:null,
          marquee:!!input.marquee,framing:!!input.framing,placing:!!input.placing
        }
      }
      const events=[],totals={},active=new Set(),types=['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','touchcancel']
      const listen=(where,target)=>{
        const record=e=>{
          totals[where+':'+e.type]=(totals[where+':'+e.type]??0)+1
          if(where==='stage'&&e.type==='pointerdown')active.add(e.pointerId)
          const touch=e.changedTouches?.[0],item={
            where,type:e.type,trusted:e.isTrusted,target:describe(e.target),
            pointerType:e.pointerType??null,id:e.pointerId??null,primary:e.isPrimary??null,
            pointers:active.size,touches:e.touches?.length??null,changed:e.changedTouches?.length??null,
            x:e.clientX??touch?.clientX??null,y:e.clientY??touch?.clientY??null,
            hit:describe(document.elementFromPoint(e.clientX??touch?.clientX??0,e.clientY??touch?.clientY??0)),
            before:state()
          }
          if(events.length<160)events.push(item)
          queueMicrotask(()=>{item.after=state()})
          if(where==='stage'&&(e.type==='pointerup'||e.type==='pointercancel'))active.delete(e.pointerId)
        }
        for(const type of types)target.addEventListener(type,record,{capture:true,passive:true})
        return ()=>{for(const type of types)target.removeEventListener(type,record,true)}
      }
      const stopDocument=listen('document',document),stopStage=listen('stage',stage)
      const rect=stage.getBoundingClientRect()
      window.__canvasGroupDragWitness={
        before:state(),start:{layout,screen,viewport:vv?{left:vv.offsetLeft,top:vv.offsetTop,width:vv.width,height:vv.height}:null,
          label:describe(label),hitLayout:describe(document.elementFromPoint(...layout)),
          hitScreen:describe(document.elementFromPoint(...screen)),stage:{left:rect.left,top:rect.top,width:rect.width,height:rect.height}},
        events,totals,read:()=>{stopDocument();stopStage();return {before:window.__canvasGroupDragWitness.before,
          start:window.__canvasGroupDragWitness.start,events,totals,after:state()}}
      }
      return true
    `)
    const beforeDragUndo = run<number>(
      'return view().documentLease.document.session.history.undo',
      'history before group drag'
    )
    let trace: unknown
    try {
      await steps.within('drag group frame', () => input(coords, [coords[0] + 24, coords[1] + 18]))
    } finally {
      trace = run<unknown>(
        'const result=window.__canvasGroupDragWitness.read();delete window.__canvasGroupDragWitness;return result'
      )
    }
    await saved(
      'group drag saved',
      `view().documentLease.document.session.history.undo===${beforeDragUndo + 1}`
    )
    const moved = run<typeof before>('return (await read()).nodes')
    if (
      moved.some(
        (n) =>
          Math.abs(n.x - before.find((b) => b.id === n.id)!.x - 24 / zoom) > 0.5 ||
          Math.abs(n.y - before.find((b) => b.id === n.id)!.y - 18 / zoom) > 0.5
      )
    )
      console.info('Canvas group drag witness', JSON.stringify(trace))
    for (const n of moved) {
      expect(n.x - before.find((b) => b.id === n.id)!.x).toBeCloseTo(24 / zoom, 0)
      expect(n.y - before.find((b) => b.id === n.id)!.y).toBeCloseTo(18 / zoom, 0)
    }
    shot('moved-group')
    await click('Ungroup selected group')
    await until(
      `(async()=>{const g=await read();return g.nodes.length===3&&!g.nodes.some(n=>n.id===${JSON.stringify(group.id)})})()`,
      'ungroup persisted'
    )
    await saved('ungroup save settled')
    expect(run<number>('return (await read()).nodes.length')).toBe(3)
    await steps.within('agent continuation', () =>
      run(`
      const scope=new window.__abeleTest.ScopeResolver();scope.setFullVaultAccess(true)
      const ctx={scope,interactive:true},tools=Object.fromEntries(window.__abeleTest.createAgentTools().map(t=>[t.name,t]))
      const read=JSON.parse((await tools.canvas_read.execute('sample-read',{path},undefined,ctx)).content[0].text)
      await tools.canvas_edit.execute('sample-agent',{path,revision:read.revision,ops:[{op:'update',id:'alpha',patch:{text:'Agent continuation'}}]},undefined,ctx)
      return true
    `)
    )
    await saved(
      'agent continuation saved',
      "(await read()).nodes.find(n=>n.id==='alpha')?.text==='Agent continuation'"
    )
    await changeHistory('undo', 'agent continuation')
    expect(run<string>("return (await read()).nodes.find(n=>n.id==='alpha').text")).toBe(
      'First concept'
    )
    await changeHistory('undo', 'ungroup')
    expect(
      run<boolean>(`return (await read()).nodes.some(n=>n.id===${JSON.stringify(group.id)})`)
    ).toBe(true)
    await changeHistory('undo', 'group drag')
    const restored = run<typeof before>('return (await read()).nodes')
    expect(restored.map((n) => [n.id, n.x, n.y])).toEqual(before.map((n) => [n.id, n.x, n.y]))
    await changeHistory('redo', 'group drag')
    await changeHistory('redo', 'ungroup')
    await changeHistory('redo', 'agent continuation')
    expect(run<string>("return (await read()).nodes.find(n=>n.id==='alpha').text")).toBe(
      'Agent continuation'
    )
    shot('ungrouped-history')
  }, 120_000)

  it('uses two fingers for navigation without leaving an accidental card move', async () => {
    await fit()
    shot('before-pinch')
    const before = run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')
    const history = run<number>('return view().documentLease.document.session.history.undo')
    const zoom = run<number>('return view().viewer.camera.zoom')
    run<{ x: number; y: number }>(`
      const stage=view().viewer.stage,r=stage.getBoundingClientRect()
      const x=${onPhone()}?innerWidth/2:r.left+r.width/2,y=${onPhone()}?innerHeight/2:r.top+r.height/2,under=document.elementFromPoint(x,y)
      if (!stage.contains(under)) throw Error('Pinch stage is covered: '+under?.className+' — '+(under?.textContent??'').slice(0,160)+' '+JSON.stringify({dirty:view().documentLease.document.session.dirty,steps:view().documentLease.document.session.pendingSteps,conflict:view().documentLease.document.session.conflict}))
      const events=[],active=new Set()
      const record=e=>{
        if(e.type==='pointerdown')active.add(e.pointerId)
        events.push({type:e.type,id:e.pointerId,trusted:e.isTrusted,pointer:e.pointerType,x:e.clientX,y:e.clientY,active:active.size})
        if(e.type==='pointerup'||e.type==='pointercancel')active.delete(e.pointerId)
      }
      const types=['pointerdown','pointermove','pointerup','pointercancel']
      for(const type of types)stage.addEventListener(type,record,true)
      window.__canvasPinchWitness={events,dispose:()=>{for(const type of types)stage.removeEventListener(type,record,true)}}
      return {x:Math.round(x),y:Math.round(y)}
    `)
    try {
      if (onPhone()) driver(['pinch', '1.3'])
      else
        await withNativeInput(() =>
          run(`
      const v=view(),n=v.viewer.graph.nodes.find(n=>n.id==='note'),c=v.viewer.camera,r=v.viewer.stage.getBoundingClientRect(),
        x=Math.round(r.left+(n.x+n.width/2-c.x)*c.zoom),y=Math.round(r.top+(n.y+n.height/2-c.y)*c.zoom)
      const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
      try {
        const first={id:1,x,y},second={id:2,x:x+80,y:y+40}
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[first]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...first,x:x+16,y:y+12}]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...first,x:x+16,y:y+12},second]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...first,x:x-20,y:y-10},{...second,x:x+100,y:y+50}]})
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      } finally {if(owned)cdp.detach()}return true
    `)
        )
    } finally {
      run('window.__canvasPinchWitness.dispose();return true')
    }
    const delivered = run<{ type: string; id: number; trusted: boolean; active: number }[]>(
      'const events=window.__canvasPinchWitness.events;delete window.__canvasPinchWitness;return events'
    )
    console.info('Canvas pinch pointers', delivered)
    expect(
      new Set(delivered.filter((e) => e.type === 'pointerdown' && e.trusted).map((e) => e.id)).size
    ).toBe(2)
    expect(delivered.some((e) => e.type === 'pointermove' && e.trusted && e.active === 2)).toBe(
      true
    )
    expect(run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')).toBe(
      before
    )
    expect(run<number>('return view().documentLease.document.session.history.undo')).toBe(history)
    expect(run<boolean>('return view().documentLease.document.session.dirty')).toBe(false)
    expect(run<number>('return view().viewer.camera.zoom')).not.toBe(zoom)
    await input(point('note'))
    expect(run<boolean>("return view().viewer.selection.has('note')")).toBe(true)
    shot('pinch-selection')
  }, 120_000)
})
