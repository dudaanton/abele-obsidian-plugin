import { submitNativeRename, typeNativeSearch } from './helpers/phoneHostControls'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { randomUUID } from 'node:crypto'
import { evalAsync } from './helpers/githubLive'
import {
  activeVaultName,
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
  vaultCli,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { screenshot, swipe, tap, typeText } from './helpers/phone'
import { withNativeInput } from './helpers/nativeInput'
import { shotDir } from './helpers/shots'
import { RESTORE_PHONE_SCRIPT } from './helpers/phoneState'
import { canvasChrome, openViewActionMenu } from './helpers/canvasChrome'
import { typeField } from './helpers/typeField'
import { ownAlwaysUpdateLinks } from './helpers/alwaysUpdateLinks'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const mobile = process.env.CANVAS_ACCEPTANCE_MOBILE === '1'
const DIR = `Sample canvas acceptance ${randomUUID()}`
const NOTE = `sample-note-${randomUUID()}`
const SHOTS = shotDir('canvas-acceptance')
const PRELUDE = `
  const path=${JSON.stringify(`${DIR}/Sample diagram.canvas`)}
  const view=()=>app.workspace.getLeavesOfType('abele-canvas').find(l=>l.view.file?.path===path)?.view
  const button=label=>view()?.contentEl.querySelector('[aria-label="'+label+'"]')
  const graph=async()=>JSON.parse(await app.vault.read(app.vault.getAbstractFileByPath(path)))
  const scope=new window.__abeleTest.ScopeResolver();scope.setFullVaultAccess(true)
  const ctx={scope,interactive:true}
  const tools=Object.fromEntries(window.__abeleTest.createAgentTools().map(t=>[t.name,t]))
  const call=async(name,params)=>tools[name].execute('sample-acceptance',params,undefined,ctx)
  const parsed=result=>JSON.parse(result.content[0].text)
  const read=async()=>parsed(await call('canvas_read',{path,detail:'full'}))
  const embed=()=>window.__canvasAcceptance?.embedLeaf?.view.contentEl.querySelector('.abele-canvas-embed-picture')
`
const cli =
  !onPhone() && available ? vaultCli(process.env.OBSIDIAN_TEST_VAULT ?? activeVaultName()) : null
const run = <T>(body: string): T => {
  const expression = `(async()=>{${PRELUDE}return await(async()=>{${body}})()})()`
  return cli
    ? cli.evalAwait<T>(expression, 120_000)
    : evalAsync<T>(`(async()=>JSON.stringify(await ${expression}))()`, 120_000)
}
const pageWait = <T>(probe: string, budgetMs = 20_000) =>
  run<T>(`
  const deadline=performance.now()+${budgetMs}
  do {
    const result=await (async()=>{${probe}})()
    if(result)return result
    await new Promise(resolve=>setTimeout(resolve,150))
  } while(performance.now()<deadline)
  throw Error('Canvas condition did not settle: '+${JSON.stringify(probe)})
`)
const until = async (expression: string) => {
  pageWait(`return !!(${expression})`)
}
const input = async (from: number[], to = from) => {
  if (onPhone()) {
    if (from[0] === to[0] && from[1] === to[1]) tap(from[0], from[1])
    else swipe(from[0], from[1], to[0], to[1])
  } else
    await withNativeInput(() =>
      run(`
      const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
      const touch=${mobile},x=${from[0]},y=${from[1]},dx=${to[0] - from[0]},dy=${to[1] - from[1]}
      const send=(type,x,y)=>touch
        ?nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{id:1,x,y}]})
        :nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type,x,y,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1})
      try{
        await send(touch?'touchStart':'mousePressed',x,y)
        if(dx||dy)for(let i=1;i<=12;i++){await send(touch?'touchMove':'mouseMoved',x+dx*i/12,y+dy*i/12);await new Promise(r=>setTimeout(r,16))}
        await send(touch?'touchEnd':'mouseReleased',x+dx,y+dy)
        if(touch)await new Promise(r=>setTimeout(r,350)) // Wait for the browser's compatibility click.
        // A notification can appear under the pointer and pause its dismissal while hovered.
        if(!touch)await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:innerHeight-1,buttons:0})
      }finally{if(owned)cdp.detach()}return true
    `)
    )
}
const press = async (expression: string) => {
  const geometry = `const el=${expression};if(!el)return null;const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);if(!r.width||!r.height||x<0||y<0||x>=innerWidth||y>=innerHeight||!el.contains(document.elementFromPoint(x,y)))return null;return[x,y]`
  const point = pageWait<number[]>(`
    const measure=()=>{${geometry}}
    const first=measure()
    if(!first)return null
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    const second=measure()
    return JSON.stringify(first)===JSON.stringify(second)?second:null
  `)
  await input(point)
}
const chrome = canvasChrome({ run, press, until, at: (p) => input(p), phone: onPhone() })
/** Presses what does `label` on the canvas's tool bar, its column or the bar over the picked. */
const click = (label: string) => chrome.click(label)
const type = async (text: string, selector: string) => {
  if (onPhone()) {
    pageWait(`
      const measure=()=>{
        const el=document.querySelector(${JSON.stringify(selector)}),r=el?.getBoundingClientRect()
        const keyboard=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--keyboard-height'))||0
        return el && document.activeElement===el && keyboard>0
          ? JSON.stringify([keyboard,visualViewport.height,r.top,r.bottom]) : null
      }
      const first=measure()
      if(!first)return false
      await new Promise(resolve=>setTimeout(resolve,150))
      return first===measure()
    `)
    await typeField(text, {
      type: typeText,
      read: () =>
        run<string>(`
        const el=document.querySelector(${JSON.stringify(selector)})
        if(!el||document.activeElement!==el)throw Error('The typing field lost focus')
        return el.value
      `),
      select: () =>
        run(`
        const el=document.querySelector(${JSON.stringify(selector)})
        if(!el||document.activeElement!==el)throw Error('The typing field lost focus')
        el.setSelectionRange(0,el.value.length);return true
      `),
    })
  } else
    await withNativeInput(() =>
      run(`
      const cdp=require('@electron/remote').getCurrentWebContents().debugger,owned=!cdp.isAttached();if(owned)cdp.attach('1.3')
      try{await nativeInputCommand(cdp, 'Input.insertText',{text:${JSON.stringify(text)}})}finally{if(owned)cdp.detach()}return true
    `)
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
const saved = () =>
  until(
    "view()?.documentLease&&!view().documentLease.document.session.dirty&&!button('Add text card').disabled"
  )
const fit = async () => {
  await click('Fit diagram')
  // The first sweep can race the new tab's initial layout. A resize refits the camera and
  // cancels the active gesture, so wait for the viewer's actual fit and two stable frames.
  pageWait(`
    const v=view()?.viewer
    if(!v||v.animation||v.pendingFocus||!v.fitted||!v.stage.clientWidth||!v.stage.clientHeight)return false
    const w=v.stage.clientWidth,h=v.stage.clientHeight,c={...v.camera}
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    return !v.animation&&!v.pendingFocus&&v.stage.clientWidth===w&&v.stage.clientHeight===h&&
      v.camera.x===c.x&&v.camera.y===c.y&&v.camera.zoom===c.zoom
  `)
}
const notePoint = (): number[] =>
  run(
    `const v=view().viewer,c=v.camera,r=v.stage.getBoundingClientRect(),n=v.graph.nodes.find(n=>n.type==='file');return[Math.round(r.left+(n.x+n.width*0.3-c.x)*c.zoom),Math.round(r.top+(n.y+n.height*0.7-c.y)*c.zoom)]`
  )
const openMenu = (title: string) =>
  openViewActionMenu(
    { run, press, until, phone: onPhone() },
    'Export diagram picture',
    `view().containerEl.querySelector('[aria-label="Export diagram picture"]')`,
    title,
    '!!view()?.containerEl.isConnected && view() === app.workspace.activeLeaf?.view'
  )
const exportWhole = async (format: string) => {
  await (
    await openMenu(`Export whole canvas as ${format.toUpperCase()}`)
  )()
  await until(`view().lastExport?.extension===${JSON.stringify(format)}&&!view().exportController`)
  return run<string>('return view().lastExport.path')
}

describe.skipIf(!available)('shared human and agent canvas acceptance', () => {
  let restoreLinks: (() => void) | undefined
  let size: number[] | null = null
  beforeAll(async () => {
    if (mobile && !onPhone()) {
      size = evalJson<number[]>(`require('@electron/remote').getCurrentWindow().getContentSize()`)
      await reloadApp('app.emulateMobile(true)')
      evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(390,844)`)
    } else if (!onPhone()) await reloadApp()
    restoreLinks = ownAlwaysUpdateLinks()
    run(`
      if(app.vault.getAbstractFileByPath(${JSON.stringify(DIR)}))throw Error('Synthetic folder already exists')
      window.__canvasAcceptance={layout:app.workspace.getLayout(),preference:window.__abeleTest.AbeleConfig.getInstance().canvasViewer,location:app.vault.getConfig('newFileLocation'),newFolder:app.vault.getConfig('newFileFolderPath'),folder:app.vault.getConfig('attachmentFolderPath')}
      window.__abeleTest.AbeleConfig.getInstance().canvasViewer=true
      await app.vault.createFolder(${JSON.stringify(DIR)});window.__canvasAcceptance.owned=true
      if(!${onPhone()}){app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse()}
      // Own the host's creation parent even if modal focus changes its active file.
      app.vault.setConfig('newFileLocation','folder');app.vault.setConfig('newFileFolderPath',${JSON.stringify(DIR)});app.vault.setConfig('attachmentFolderPath',${JSON.stringify(DIR)})
      const note=await app.vault.create(${JSON.stringify(`${DIR}/${NOTE}.md`)},${JSON.stringify('# Linked concept\n\nA person starts; an agent continues.\n')})
      const leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(note);app.workspace.setActiveLeaf(leaf,{focus:true});await app.workspace.revealLeaf(leaf);return true
    `)
    // A new canvas goes beside the note in front. After the reload the restored layout can take
    // the front back for a moment, and the canvas then lands in the vault's root.
    pageWait(
      `return app.workspace.getActiveFile()?.path===${JSON.stringify(`${DIR}/${NOTE}.md`)}`,
      15_000
    )
  }, 120_000)
  afterAll(async () => {
    try {
      run(`
        // Cancel while the input still owns focus: blurring it first commits the name.
        const prompt=document.querySelector('.abele-prompt__field')?.closest('.modal')
        if(prompt){const cancel=[...prompt.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cancel');if(!cancel)throw Error('Naming prompt has no cancel action');cancel.click()}
        await new Promise(done=>requestAnimationFrame(done))
        if(document.querySelector('.abele-prompt__field'))throw Error('Naming prompt remained open during cleanup')
        document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
        const state=window.__canvasAcceptance,leaves=[];app.workspace.iterateAllLeaves(l=>{if(l.view.file?.path.startsWith(${JSON.stringify(DIR + '/')}))leaves.push(l)})
        for(const leaf of leaves){leaf.view.documentLease?.document.discardDraft();leaf.detach()}
        if(state?.owned){const dir=app.vault.getAbstractFileByPath(${JSON.stringify(DIR)});if(dir)await app.vault.delete(dir,true)}
        if(state){window.__abeleTest.AbeleConfig.getInstance().canvasViewer=state.preference;app.vault.setConfig('newFileLocation',state.location);app.vault.setConfig('newFileFolderPath',state.newFolder);app.vault.setConfig('attachmentFolderPath',state.folder);await app.workspace.changeLayout(state.layout)}
        await app.workspace.requestSaveLayout.run()
        delete window.__canvasAcceptance;return true
      `)
    } finally {
      try {
        if (size) {
          await reloadApp('app.emulateMobile(false)')
          evalRaw(
            `require('@electron/remote').getCurrentWindow().setContentSize(${size[0]},${size[1]})`
          )
        }
      } finally {
        restoreLinks?.()
      }
    }
  }, 120_000)

  let linked = false
  let annotated = false
  const timeSteps = (first: string) => {
    let activeStep = first
    let stepStarted = performance.now()
    const step = (next: string) => {
      const now = performance.now()
      console.info(`Canvas acceptance: ${activeStep} ${Math.round(now - stepStarted)} ms`)
      activeStep = next
      stepStarted = now
    }
    onTestFailed(() => {
      console.info(
        `Canvas acceptance: ${activeStep} stopped at ${Math.round(performance.now() - stepStarted)} ms`
      )
      console.info(
        'Canvas acceptance failure:',
        run(`return {active:app.workspace.getActiveFile()?.path,
        canvases:app.workspace.getLeavesOfType('abele-canvas').map(l=>l.view.file?.path),
        rename:document.querySelector('.mod-file-rename')?.textContent,
        embed:embed()&&{src:embed().src.slice(0,80),complete:embed().complete,width:embed().naturalWidth},
        embedStatus:window.__canvasAcceptance?.embedLeaf?.view.contentEl.querySelector('.abele-canvas-embed-status')?.textContent}`)
      )
      shot('failure')
    })
    return step
  }

  it('creates the diagram and links a note', async () => {
    const step = timeSteps('create canvas')
    run("app.commands.executeCommandById('abele:new-canvas');return true")
    await press('document.querySelector(\'[aria-label="Canvas name"]\')')
    await type('Sample diagram', '[aria-label="Canvas name"]')
    await press(
      `document.querySelector('[aria-label="Canvas name"]')?.value==="Sample diagram"
        ? [...document.querySelectorAll(".abele-canvas-input button")].find(el=>el.textContent==="Create") : null`
    )
    expect(
      pageWait<{ count: number }>(
        'if (!view()?.editor) return false; return {count:(await graph()).nodes.length}'
      )
    ).toEqual({ count: 0 })
    step('add linked note')
    await click('Add note or attachment')
    if (!(await typeNativeSearch(run, NOTE.slice(12, 20)))) {
      await press('document.querySelector(".prompt-input")')
      await type(NOTE, '.prompt-input')
    }
    await press(
      `[...document.querySelectorAll('.suggestion-item')].find(el=>el.textContent.includes(${JSON.stringify(`${DIR}/${NOTE}.md`)}))`
    )
    await until(`!document.querySelector(".prompt-input") &&
      view()?.documentLease && !view().documentLease.document.session.dirty &&
      !button('Add text card').disabled &&
      (await graph()).nodes[0]?.file===${JSON.stringify(`${DIR}/${NOTE}.md`)}`)
    step('complete')
    linked = true
  }, 180_000)

  it('annotates and moves the linked card, continues with the agent and opens the renamed note', async () => {
    expect(linked, 'The diagram and linked note are required').toBe(true)
    const step = timeSteps('draw annotation')
    await click('Canvas drawing tools')
    await click('Draw with pen')
    await fit()
    const start = notePoint()
    await input(start, [start[0] + 50, start[1] + 8])
    await saved()
    const before = run<{ id: string; points: number[]; bounds: { x: number; y: number } }>(
      'return (await read()).ink[0]'
    )
    expect(before.points.length).toBeGreaterThan(6)
    expect(run<number>('return (await graph()).nodes[0].abele.ink.length')).toBe(1)
    step('move annotated card')
    const originalNode = run<{ x: number; y: number }>('return (await graph()).nodes[0]')
    await click('Canvas drawing tools')
    const move = notePoint()
    await input(move, [move[0] + 22, move[1] + 16])
    await until(
      `(await graph()).nodes[0].x!==${originalNode.x}&&(await graph()).nodes[0].y!==${originalNode.y}`
    )
    await saved()
    const moved = run<{ same: boolean; dx: number; dy: number; inkDx: number; inkDy: number }>(`
      const n=(await graph()).nodes[0],ink=(await read()).ink[0]
      return{same:JSON.stringify(ink.points)===${JSON.stringify(JSON.stringify(before.points))},dx:n.x-(${originalNode.x}),dy:n.y-(${originalNode.y}),inkDx:ink.bounds.x-(${before.bounds.x}),inkDy:ink.bounds.y-(${before.bounds.y})}
    `)
    expect(moved.same).toBe(true)
    expect(Math.abs(moved.dx)).toBeGreaterThan(1)
    expect(Math.abs(moved.dy)).toBeGreaterThan(1)
    expect(moved.inkDx).toBeCloseTo(moved.dx)
    expect(moved.inkDy).toBeCloseTo(moved.dy)
    step('continue with agent')
    run(`
      const n=(await graph()).nodes[0];window.__canvasAcceptance.node=n.id
      await call('canvas_edit',{path,revision:(await read()).revision,ops:[
        {op:'add_node',node:{id:'result',kind:'shape',shape:'pill',label:'Agent continuation',x:n.x+n.width+100,y:n.y,width:260,height:160}},
        {op:'connect',edge:{id:'next',fromNode:n.id,toNode:'result',label:'continue'}},
        {op:'add_ink',node:n.id,stroke:{version:1,id:'agent-ink',tool:'marker',points:[40,110,0.5,150,110,0.5],frame:{width:n.width,height:n.height}}},
      ]})
      await call('canvas_steps',{path,revision:(await read()).revision,ops:[{op:'replace',steps:[
        {id:'start',reveal:[n.id],focus:n.id,say:'Start with the linked concept and its annotation.'},
        {id:'continue',reveal:['result'],highlight:['result','next'],say:'Continue with the result.'},
      ]}]})
      return true
    `)
    await until('view().viewer.graph.nodes.length===2')
    expect(run<string[]>('return (await read()).ink.map(s=>s.id)')).toEqual(
      expect.arrayContaining([before.id, 'agent-ink'])
    )
    step('rename linked note')
    // Rename via the host's normal rename UI, then open through the canvas action.
    expect(run<boolean>("return app.vault.getConfig('alwaysUpdateLinks')")).toBe(true)
    run(
      `app.fileManager.promptForFileRename(app.vault.getAbstractFileByPath(${JSON.stringify(`${DIR}/${NOTE}.md`)}));return true`
    )
    if (!(await submitNativeRename(run, 'sample-renamed'))) {
      await until('document.activeElement?.matches(".rename-textarea")')
      await type('sample-renamed', '.rename-textarea')
      expect(run<string>('return document.activeElement.value')).toBe('sample-renamed')
      if (onPhone()) await evalLong(RESTORE_PHONE_SCRIPT, 30_000)
      await press('document.querySelector(".mod-file-rename button.mod-cta")')
    }
    await until(
      `!document.querySelector('.mod-file-rename') &&
        !!app.vault.getAbstractFileByPath(${JSON.stringify(`${DIR}/sample-renamed.md`)}) &&
        view().viewer.graph.nodes.some(n=>n.file===${JSON.stringify(`${DIR}/sample-renamed.md`)})`
    )
    step('open linked note')
    await until('!document.querySelector(".notice")')
    await fit()
    await input(notePoint())
    await click('Open selected card')
    pageWait(`
      if(app.workspace.getActiveFile()?.path!==${JSON.stringify(`${DIR}/sample-renamed.md`)})return false
      await app.workspace.revealLeaf(view().leaf)
      return true
    `)
    await fit()
    shot('canvas')

    step('complete')
    annotated = true
  }, 180_000)

  it('embeds, plays and exports the annotated diagram', async () => {
    expect(annotated, 'The annotated and renamed diagram is required').toBe(true)
    const step = timeSteps('render reading embed')
    run(`
      const note=await app.vault.create(${JSON.stringify(`${DIR}/sample-embed.md`)},${JSON.stringify(`# Living explanation\n\n![[${DIR}/Sample diagram.canvas]]\n\nThe picture follows the diagram.\n`)})
      const leaf=(${createFixtureTab})(app.workspace);await leaf.setViewState({type:'markdown',state:{file:note.path,mode:'preview'},active:true});await app.workspace.revealLeaf(leaf);window.__canvasAcceptance.embedLeaf=leaf;return true
    `)
    pageWait(
      'if(!embed()?.complete||!embed()?.naturalWidth)return false;window.__canvasAcceptance.oldPicture=embed().src;return true'
    )
    run(
      `await call('canvas_edit',{path,revision:(await read()).revision,ops:[{op:'update',id:'result',patch:{text:'Updated agent continuation'}}]});return true`
    )
    await until(
      'embed()?.complete&&embed()?.naturalWidth>0&&embed().src!==window.__canvasAcceptance.oldPicture'
    )
    expect(
      run<boolean>(`
      const result=await call('look_at_canvas',{path,maxSide:1600})
      return embed().src===result.injectMessages[0].content.find(c=>c.type==='image_url').image_url.url
    `)
    ).toBe(true)
    shot('embedded-reading')
    step('render live preview embed')
    run(
      'await window.__canvasAcceptance.embedLeaf.view.setState({mode:"source",source:false},{});window.__canvasAcceptance.embedLeaf.view.editor.setCursor({line:4,ch:0});return true'
    )
    await until('embed()?.complete&&embed()?.naturalWidth>0')
    shot('embedded-live-preview')

    step('play walkthrough')
    run('await app.workspace.revealLeaf(view().leaf);return true')
    await click('Play walkthrough')
    await until('view().viewer.step===1')
    expect(run<number>('return view().viewer.scene().graph.nodes.length')).toBe(1)
    const source = run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')
    step('open export menu')
    const choosePng = await openMenu('Export whole canvas as PNG')
    shot('export-menu')
    step('export and compare PNG')
    await choosePng()
    await until('view().lastExport?.extension==="png"&&!view().exportController')
    const png = run<string>('return view().lastExport.path')
    expect(
      run<boolean>(`
      const result=parsed(await call('canvas_export',{path,output:${JSON.stringify(`${DIR}/sample-agent.png`)},format:'png'}))
      const a=new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(png)}))),b=new Uint8Array(await app.vault.readBinary(app.vault.getAbstractFileByPath(result.path)))
      return result.visible.length===2&&a.length===b.length&&a.every((v,i)=>v===b[i])
    `)
    ).toBe(true)
    step('export PDF')
    const pdf = await exportWhole('pdf')
    expect(
      run<string>(
        `return new TextDecoder().decode((await app.vault.readBinary(app.vault.getAbstractFileByPath(${JSON.stringify(pdf)}))).slice(0,8))`
      )
    ).toBe('%PDF-1.4')
    expect(run<string>('return await app.vault.read(app.vault.getAbstractFileByPath(path))')).toBe(
      source
    )
    step('open exported image')
    run(
      `const leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(png)}));await app.workspace.revealLeaf(leaf);return true`
    )
    await until(`app.workspace.getActiveFile()?.path===${JSON.stringify(png)}`)
    await until('!document.querySelector(".notice")')
    shot('exported-image')
    step('complete')
  }, 180_000)
})
