import { pressViewAction } from './helpers/phoneHostControls'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evalAsync } from './helpers/githubLive'
import { hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { swipe, screenshot, driver, swipeDriverArgs, typeText } from './helpers/phone'
import { withNativeInput } from './helpers/nativeInput'
import { shotDir } from './helpers/shots'
import { canvasChrome, menuItem } from './helpers/canvasChrome'
import { CANVAS_TRACE_DUMP, CANVAS_TRACE_INSTALL } from './helpers/canvasTrace'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const DIR = 'Sample canvas connections'
const SHOTS = shotDir('canvas-connections')
const PRELUDE = `
  const path=${JSON.stringify(`${DIR}/sample.canvas`)}
  const view=()=>app.workspace.getLeavesOfType('abele-canvas').find(l=>l.view.file?.path===path)?.view
  const button=label=>view()?.contentEl.querySelector('[aria-label="'+label+'"]')
  const read=async()=>JSON.parse(await app.vault.read(app.vault.getAbstractFileByPath(path)))
`
const run = <T>(body: string): T =>
  evalAsync<T>(`(async()=>{${PRELUDE} return JSON.stringify(await (async()=>{${body}})())})()`)
const until = async (expression: string) => {
  try {
    await expect
      .poll(() => run<boolean>(`return !!(${expression})`), { timeout: 15_000 })
      .toBe(true)
  } catch (error) {
    console.info(
      'Canvas label failure state:',
      run(`return {
      keyboard:getComputedStyle(document.body).getPropertyValue('--keyboard-height'),
      focused:document.activeElement?.outerHTML?.slice(0,300),
      labelling:view()?.editor.controls.labelling(),edges:(await read()).edges
    }`)
    )
    console.info('Canvas trace at a failed wait:', expression, JSON.stringify(traced()))
    throw error
  }
}
const traced = () => {
  try {
    return run<unknown>(CANVAS_TRACE_DUMP)
  } catch (error) {
    return String(error)
  }
}
const trace = () => run<boolean>(CANVAS_TRACE_INSTALL)
const saved = () =>
  until(
    "view()?.documentLease&&!view().documentLease.document.session.dirty&&!button('Add text card').disabled"
  )
const input = async (from: number[], to = from) => {
  if (onPhone()) {
    if (from[0] === to[0] && from[1] === to[1])
      run(`await window.__e2eHost.tap(${from[0]},${from[1]});return true`)
    else swipe(from[0], from[1], to[0], to[1])
  } else
    await withNativeInput(() =>
      run(`
    const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
    try {
      await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x:${from[0]},y:${from[1]},button:'left',buttons:1,clickCount:1})
      for(let i=1;i<=8;i++){await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:${from[0]}+(${to[0] - from[0]})*i/8,y:${from[1]}+(${to[1] - from[1]})*i/8,button:'left',buttons:1});await new Promise(r=>setTimeout(r,30))}
      await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x:${to[0]},y:${to[1]},button:'left',buttons:0,clickCount:1})
    } finally {if(owned)cdp.detach()}return true
  `)
    )
}
const press = async (expression: string) => {
  // A long menu is a sheet on a phone that scrolls: an item below its fold is scrolled to, as a
  // person swipes it up, and pressed once it is in sight.
  const geometry = `const el=${expression};if(!el)return null;const r=el.getBoundingClientRect();
    const x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2),hit=document.elementFromPoint(x,y);
    if(!r.width||!r.height||r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight||!el.contains(hit)){
      if(el.closest('.menu'))el.scrollIntoView({block:'nearest'});return null}
    return [x,y]`
  await expect.poll(() => run<number[] | null>(geometry), { timeout: 15_000 }).not.toBeNull()
  await input(run<number[]>(geometry))
}
/** Two presses in one place, as quick as a person's double click or double tap. */
const double = async (at: number[]) => {
  if (onPhone()) driver(['doubletap', String(at[0]), String(at[1])])
  else
    await withNativeInput(() =>
      run(`
    const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
    try {
      for(const n of [1,2]){
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x:${at[0]},y:${at[1]},button:'left',buttons:1,clickCount:n})
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x:${at[0]},y:${at[1]},button:'left',buttons:0,clickCount:n})
        await new Promise(r=>setTimeout(r,60))}
    } finally {if(owned)cdp.detach()}return true
  `)
    )
}
const chrome = canvasChrome({ run, press, until, at: (p) => input(p), phone: onPhone() })
/**
 * Presses what does `label` on the canvas's tool bar, its column or the bar over the picked; a
 * tool is taken and a shape put down with each press let settle, as a phone needs.
 */
const click = (label: string) => chrome.act(label)
const point = (id: string, corner = false): number[] =>
  run(`
  const v=view().viewer,n=v.graph.nodes.find(n=>n.id===${JSON.stringify(id)}),c=v.camera,r=v.stage.getBoundingClientRect()
  return [Math.round(r.left+(n.x+${corner ? 'n.width' : 'n.width/2'}-c.x)*c.zoom),Math.round(r.top+(n.y+${corner ? 'n.height' : 'n.height/2'}-c.y)*c.zoom)]
`)
const endpoint = (end: 'from' | 'to') =>
  run<number[]>(
    `const r=view().contentEl.querySelector('[data-end="${end}"]').getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]`
  )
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
const type = async (text: string) => {
  if (onPhone()) {
    // DOM focus and the keyboard-height notification precede the native responder's
    // opening animation. Require a settled keyboard before submitting input once.
    let previous = 0,
      stable = 0
    await expect
      .poll(
        () => {
          const height =
            run<number>(`return view().contentEl.contains(document.activeElement)&&document.activeElement.matches('input,textarea,[contenteditable="true"]')?Math.max(
        parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height'))||0,
        window.visualViewport?Math.max(0,innerHeight-visualViewport.height-visualViewport.offsetTop):0):0`)
          stable = height > 1 && height === previous ? stable + 1 : 0
          previous = height
          return stable
        },
        { timeout: 15_000, interval: 100 }
      )
      .toBeGreaterThanOrEqual(10)
    const before = run<{
      value: string
      start: number
      end: number
      label: string
    }>(`const el=document.activeElement
      // A label written on its line is an editable element, not a field: its words and the
      // chosen part of them come from the page's selection.
      if(el.isContentEditable){const text=el.textContent,sel=getSelection(),all=sel&&sel.toString()===text&&text.length>0
        return {value:text,start:all?0:text.length,end:text.length,label:el.getAttribute('aria-label')}}
      return {value:el.value,start:el.selectionStart,end:el.selectionEnd,label:el.getAttribute('aria-label')}`)
    const expected = before.value.slice(0, before.start) + text + before.value.slice(before.end)
    // One native key path: the generic focused-field helper may partially type before a
    // fallback, dropping a prefix or duplicating delivered input. Never replay uncertain text.
    typeText(text, 'keys')
    console.info('Canvas native typing:', {
      before,
      after: run(
        `const el=document.activeElement;return {label:el?.getAttribute('aria-label'),value:el?.isContentEditable?el.textContent:el?.value}`
      ),
    })
    await expect
      .poll(
        () =>
          run<string>(
            'const el=document.activeElement;return el?.isContentEditable?el.textContent:el?.value'
          ),
        { timeout: 15_000 }
      )
      .toBe(expected)
  } else
    await withNativeInput(() =>
      run(
        `const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3');try{await nativeInputCommand(cdp, 'Input.insertText',{text:${JSON.stringify(text)}})}finally{if(owned)cdp.detach()}return true`
      )
    )
}
const shot = (name: string) => {
  const path = `${SHOTS}/${name}.png`
  if (onPhone()) screenshot(path)
  else
    run(
      `const image=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(path)},image.toPNG());return true`
    )
}
const reopen = async () => {
  run(
    `const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'abele-canvas',state:{file:path},active:true});await app.workspace.revealLeaf(leaf);return true`
  )
  await until('view()?.editor')
  trace()
}

describe.skipIf(!available)('shapes and connections with real pointer input', () => {
  beforeAll(() => {
    run(`
      if(app.vault.getAbstractFileByPath(${JSON.stringify(DIR)}))throw Error('Synthetic folder already exists')
      window.__canvasConnections={layout:app.workspace.getLayout()}
      await app.vault.createFolder(${JSON.stringify(DIR)});window.__canvasConnections.owned=true
      await app.vault.create(path,JSON.stringify({nodes:[
        {id:'alpha',type:'text',text:'Input',x:0,y:0,width:220,height:120},
        {id:'beta',type:'text',text:'Process',x:360,y:0,width:220,height:120},
        {id:'gamma',type:'text',text:'Result',x:360,y:240,width:220,height:120}
      ],edges:[],abele:{future:{opaque:true}}}))
      return true
    `)
  }, 120_000)
  afterAll(() => {
    run(`
      const fixture=window.__canvasConnections,leaves=[]
      app.workspace.iterateAllLeaves(l=>{if(l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')}))leaves.push(l)})
      for(const leaf of leaves){leaf.view.documentLease?.document.discardDraft();leaf.detach()}
      if(fixture?.owned){const folder=app.vault.getAbstractFileByPath(${JSON.stringify(DIR)});if(folder)await app.vault.delete(folder,true)}
      if(fixture?.layout)await app.workspace.changeLayout(fixture.layout)
      delete window.__canvasConnections;return true
    `)
  }, 120_000)

  it('adds a shape with typed text and changes a selected card into a shape', async () => {
    await reopen()
    shot('shape-palette')
    await click('Add canvas shape')
    await press('view().contentEl.querySelector("textarea")')
    await type('A new shape')
    await expect
      .poll(() => run<string>('return view().contentEl.querySelector("textarea").value'), {
        timeout: 15_000,
      })
      .toBe('A new shape')
    shot('shape-keyboard')
    // Card text saves itself: the file gets it while the card is open; a press on empty canvas
    // leaves it (the field stands on the card itself).
    await until("view().editor.editing&&(await read()).nodes.some(n=>n.text==='A new shape')")
    await chrome.click('Save text')
    await until('!view().editor.editing')
    await saved()
    expect(
      run<boolean>(
        "return (await read()).nodes.some(n=>n.text==='A new shape'&&n.styleAttributes.shape==='rectangle')"
      )
    ).toBe(true)
    // Leaving the field (a press on empty canvas) let go of the shape too: pick it, then delete.
    const added = run<string>("return (await read()).nodes.find(n=>n.text==='A new shape').id")
    await input(point(added))
    await until(`view().viewer.selection.has(${JSON.stringify(added)})`)
    await click('Delete selected card')
    await saved()
    expect(run<boolean>("return (await read()).nodes.some(n=>n.text==='A new shape')")).toBe(false)
    await fit()
    await input(point('alpha'))
    // The shape glyph over the picked card opens Obsidian's menu of shapes.
    await press(
      `view().contentEl.querySelector('.abele-canvas-chrome__picked [aria-label="Shape"]')`
    )
    await until(menuItem('Rectangle'))
    await chrome.pressMenu('Rectangle')
    await saved()
    expect(
      run<string>("return (await read()).nodes.find(n=>n.id==='alpha').styleAttributes.shape")
    ).toBe('rectangle')
  }, 120_000)

  it('connects cards, changes the caption and arrow, reconnects an endpoint and undoes', async () => {
    await click('Draw connection')
    await fit()
    await input(point('alpha'), point('beta'))
    await saved()
    expect(run<number>('return (await read()).edges.length')).toBe(1)
    const edge = run<{ id: string; fromNode: string; toNode: string }>(
      'return (await read()).edges[0]'
    )
    expect(edge).toMatchObject({ fromNode: 'alpha', toNode: 'beta' })
    await click('Select canvas objects')
    // A double press on the connection writes its label where it stands.
    const middle = run<number[]>(
      `const v=view().viewer,c=v.camera,r=v.stage.getBoundingClientRect(),edge=v.graph.edges[0],a=v.graph.nodes.find(n=>n.id===edge.fromNode),b=v.graph.nodes.find(n=>n.id===edge.toNode),end=(n,side)=>({top:[n.x+n.width/2,n.y],right:[n.x+n.width,n.y+n.height/2],bottom:[n.x+n.width/2,n.y+n.height],left:[n.x,n.y+n.height/2]})[side],p=end(a,edge.fromSide??'right'),q=end(b,edge.toSide??'left');return [Math.round(r.left+((p[0]+q[0])/2-c.x)*c.zoom),Math.round(r.top+((p[1]+q[1])/2-c.y)*c.zoom)]`
    )
    await double(middle)
    await until(`document.activeElement?.matches('.abele-canvas-chrome__label')`)
    // One double tap is enough: the phone's keyboard is up for the label without another tap.
    await type('Next step')
    await expect
      .poll(
        () =>
          run<string>(
            'return view().contentEl.querySelector(".abele-canvas-chrome__label")?.textContent.trim()'
          ),
        { timeout: 15_000 }
      )
      .toBe('Next step')
    shot('caption-keyboard')
    // Leaving the field writes the label.
    await chrome.click('Save text')
    await saved()
    await until(`(await read()).edges[0].label==='Next step'`)
    await input(middle)
    await click('Reverse connection arrows')
    await saved()
    expect(run('return (await read()).edges[0]')).toMatchObject({
      id: edge.id,
      label: 'Next step',
      fromEnd: 'arrow',
      toEnd: 'none',
    })
    shot('connection-style')
    await fit()
    await input(endpoint('to'), point('gamma'))
    await saved()
    expect(run('return (await read()).edges[0]')).toMatchObject({
      id: edge.id,
      toNode: 'gamma',
      label: 'Next step',
    })
    await click('Undo canvas change')
    await saved()
    expect(run<string>('return (await read()).edges[0].toNode')).toBe('beta')
    await click('Redo canvas change')
    await saved()
    expect(run<string>('return (await read()).edges[0].toNode')).toBe('gamma')
    // Move and resize the bound card using actual pointer gestures.
    await input(point('gamma'))
    const p = point('gamma')
    await input(p, [p[0] - 20, p[1] - 16])
    await saved()
    const c = point('gamma', true)
    await input(c, [c[0] - 16, c[1] - 12])
    await saved()
    expect(run<string>('return (await read()).edges[0].toNode')).toBe('gamma')
    await fit()
    shot('flowchart')
    // Select the connection in its visible gap, then delete and restore it. The moved card is
    // still picked and its bar stands over that gap: let go of it on empty canvas first.
    await input(chrome.emptySpot())
    await until('view().viewer.selection.size===0')
    const gap = run<number[]>(
      `const v=view().viewer,c=v.camera,r=v.stage.getBoundingClientRect(),edge=v.graph.edges[0],a=v.graph.nodes.find(n=>n.id===edge.fromNode),b=v.graph.nodes.find(n=>n.id===edge.toNode),end=(n,side)=>({top:[n.x+n.width/2,n.y],right:[n.x+n.width,n.y+n.height/2],bottom:[n.x+n.width/2,n.y+n.height],left:[n.x,n.y+n.height/2]})[side],p=end(a,edge.fromSide??'right'),q=end(b,edge.toSide??'left');return [Math.round(r.left+((p[0]+q[0])/2-c.x)*c.zoom),Math.round(r.top+((p[1]+q[1])/2-c.y)*c.zoom)]`
    )
    await input(gap)
    expect(run<boolean>(`return view().viewer.selection.has(${JSON.stringify(edge.id)})`)).toBe(
      true
    )
    await click('Delete selected card')
    await saved()
    expect(run<number>('return (await read()).edges.length')).toBe(0)
    await click('Undo canvas change')
    await saved()
    expect(run<string>('return (await read()).edges[0].id')).toBe(edge.id)
    // This is a multi-gesture workflow, not a two-minute performance assertion. Each readiness
    // wait still has its own deadline; the outer guard includes time queued for native input.
  }, 360_000)

  it('draws a free arrow, edits its endpoints, and retains it through a real native Canvas move', async () => {
    await click('Draw free arrow')
    await fit()
    const points = run<number[]>(
      `const r=view().viewer.stage.getBoundingClientRect();return [Math.round(r.left+r.width*.15),Math.round(r.top+r.height*.7),Math.round(r.left+r.width*.4),Math.round(r.top+r.height*.9)]`
    )
    await input(points.slice(0, 2), points.slice(2))
    await saved()
    const original = run<{ id: string }>('return (await read()).abele.lines[0]')
    expect(original).toMatchObject({ version: 1, toEnd: 'arrow' })
    await click('Select canvas objects')
    await fit()
    // The arrow is picked by a press on it; its ends then show their handles.
    const along = run<number[]>(
      `const l=view().viewer.graph.abele.lines[0],v=view().viewer,c=v.camera,r=v.stage.getBoundingClientRect();return [Math.round(r.left+((l.from.x+l.to.x)/2-c.x)*c.zoom),Math.round(r.top+((l.from.y+l.to.y)/2-c.y)*c.zoom)]`
    )
    await input(along)
    await until(`view().contentEl.querySelector('[data-end="to"]')`)
    const e = endpoint('to')
    await input(e, [e[0] + 12, e[1] - 16])
    await saved()
    const line = run('return (await read()).abele.lines[0]')
    expect(line).not.toEqual(original)
    shot('free-arrow')
    // Native handoff is chosen through the header action, not an internal edit call.
    await pressViewAction(
      run,
      () => press('view().containerEl.querySelector(\'[aria-label="Open in Obsidian Canvas"]\')'),
      'Open in Obsidian Canvas'
    )
    await until("app.workspace.getLeavesOfType('canvas').some(l=>l.view.file?.path===path)")
    await new Promise((r) => setTimeout(r, 800))
    const nativePoint = run<number[]>(
      `const leaf=app.workspace.getLeavesOfType('canvas').find(l=>l.view.file?.path===path),node=leaf.view.canvas.nodes.get('alpha'),r=node.nodeEl.getBoundingClientRect();return [Math.round(r.left+r.width/2),Math.round(r.top+r.height/2)]`
    )
    const before = run<number>("return (await read()).nodes.find(n=>n.id==='alpha').x")
    await input(nativePoint) // Native mobile Canvas selects before a card can be dragged.
    shot('native-selected')
    if (onPhone())
      driver(
        swipeDriverArgs(
          nativePoint[0],
          nativePoint[1],
          nativePoint[0] + 20,
          nativePoint[1] + 14,
          100,
          0.65
        )
      )
    else await input(nativePoint, [nativePoint[0] + 20, nativePoint[1] + 14])
    await until(`(await read()).nodes.find(n=>n.id==='alpha').x!==${before}`)
    expect(run('return (await read()).abele.lines[0]')).toEqual(line)
    expect(run('return (await read()).abele.future')).toEqual({ opaque: true })
    run(
      "app.workspace.getLeavesOfType('canvas').find(l=>l.view.file?.path===path).detach();return true"
    )
    await reopen()
    await fit()
    expect(run('return view().viewer.graph.abele.lines[0]')).toEqual(line)
    shot('native-round-trip')
  }, 120_000)
})
