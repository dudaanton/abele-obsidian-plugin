import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { evalLong, evalRaw, hasTestApi, isObsidianRunning, reloadApp } from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { closeFixtureLeaves } from './helpers/fixtureBoundary'
import { prepareMeasuredLayout } from './helpers/freshLayout'

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const shots = shotDir('timeline-drag')
const RUN_ID = randomUUID()
const probe = (footer: boolean) => String.raw`(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const until = async (label, fn) => { for (let i = 0; i < 100; i++) { const v = fn(); if (v) return v; await wait(100) } throw Error('timeline not ready: '+label) }
  const folder = ${JSON.stringify(`Sample drag probe ${RUN_ID}`)}
  const label = ${JSON.stringify(`sample-drag-${RUN_ID}`)}
  const day = offset => { const d = new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()+offset); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0') }
  const report = {phase:'setup',events:[]}
  await until('workspace layout',()=>app.workspace.layoutReady && app.workspace.rootSplit)
  const layout=JSON.parse(JSON.stringify(app.workspace.getLayout()))
  const picture = async name => {
    const path = ${JSON.stringify(shots)}+'/'+(${footer}?'footer':'sidebar')+'-'+(document.body.classList.contains('is-mobile')?'mobile':'desktop')+'-'+name+'.png'
    if (window.__e2eHost) await window.__e2eHost.shot(path)
    else {
      const image = await require('@electron/remote').getCurrentWebContents().capturePage()
      require('fs').writeFileSync(path,image.toPNG())
    }
  }
  let leaf,owned=false,restoreMeasuredLayout
  const previousLeaf=app.workspace.activeLeaf
  const cleanups=[]
  try {
    // The name carries this run's id: a folder already there is an earlier case's leftover.
    const leftover=app.vault.getAbstractFileByPath(folder)
    if (leftover) await app.vault.delete(leftover,true)
    await app.vault.createFolder(folder);owned=true
    const write = async (name, text) => { const f = app.vault.getAbstractFileByPath(folder+'/'+name+'.md'); if (f) await app.vault.modify(f,text); else await app.vault.create(folder+'/'+name+'.md',text) }
    await write('Sample group','Sample group\n')
    // Keep an overdue task across a month boundary on every run, including mid-month.
    const fixture=[['Sample moving',day(0),false],['Sample past',day(-new Date().getDate()),false],['Sample completed',day(-2),true],['Sample future',day(2),false]]
    for (const [name, date, done] of fixture)
      await write(name,'---\ntype: task\ndate: '+date+'\n'+(done?'completed: '+date+'\n':'')+'labels:\n  - '+label+'\ngroups:\n  - "[['+folder+'/Sample group]]"\n---\n'+name+'\n')
    // Every written task is in the store with its date, completion, label and group.
    await until('fixture task metadata', () => fixture.every(([name, date, done]) => {
      const task=window.__abeleTest.GlobalStore.getInstance().tasksList.value?.tasks.get(folder+'/'+name+'.md')
      return task?.loaded && task.date?.format('YYYY-MM-DD')===date && !!task.completedAt===done && task.labels.includes(label) && task.groups.length
    }))
    leaf = (${createFixtureTab})(app.workspace)
    await leaf.setViewState(${footer} ? { type:'markdown', state:{file:folder+'/Sample group.md',mode:'source',source:false},active:true } : {type:'abele-timeline-sidebar-view',active:true})
    await app.workspace.revealLeaf(leaf)
    restoreMeasuredLayout=await (${prepareMeasuredLayout.toString()})(app.workspace,{
      mode:document.body.classList.contains('is-mobile')||document.body.classList.contains('is-phone')?'phone':'desktop',leaf,
      minWidth:document.body.classList.contains('is-mobile')||document.body.classList.contains('is-phone')?300:760,
      minHeight:document.body.classList.contains('is-mobile')||document.body.classList.contains('is-phone')?500:600
    })
    if (${footer}) await until('group footer mount', () => { const s=leaf.view.containerEl.querySelector('.cm-scroller'); if(s) s.scrollTop=s.scrollHeight; return leaf.view.containerEl.querySelector('.abele-timeline') })
    const root = await until('timeline mount', () => leaf.view.containerEl.querySelector('.abele-timeline'))
    if (!${footer}) {
      await until('visible sidebar task publication', () => {
        const pane=root.closest('.abele-timeline-sidebar'), rect=pane?.getBoundingClientRect()
        report.sidebar={active:app.workspace.activeLeaf===leaf,connected:root.isConnected,width:rect?.width,height:rect?.height,rows:root.querySelectorAll('.abele-task-view').length}
        return report.sidebar.active && rect?.width>0 && rect?.height>0 &&
          root.querySelector('[data-abele-anchor="task:'+folder+'/Sample moving.md"]')
      })
      root.querySelector('.abele-task-label-filter').click()
      const option=await until('fixture label menu option', () => (window.__e2eHost?.surfaces.menuItems() ?? [...document.querySelectorAll('.menu-item')]).find(x=>x.textContent.trim().startsWith(label+' (')))
      option.click()
    }
    // Task titles render on first intersection. The phone sidebar's calendar can put
    // these rows below the viewport, so reveal them before waiting for painted text.
    for (const name of ['Sample moving','Sample future']) {
      const task = await until('fixture row '+name, () => root.querySelector('[data-abele-anchor="task:'+folder+'/'+name+'.md"]'))
      task.scrollIntoView({block:'center'})
      await until('visible task title '+name, () => task.textContent.includes(name))
    }
    // Only the fixture's rows are mounted (the filter applied), with titles and date labels painted.
    await until('filtered task rows and painted dates', () => {
      const rows=[...root.querySelectorAll('.abele-task-view')].map(el=>({anchor:el.dataset.abeleAnchor,text:el.textContent,fixture:!!el.dataset.abeleAnchor?.startsWith('task:'+folder+'/'),rect:el.getBoundingClientRect().toJSON()}))
      const required=['Sample moving','Sample future'].map(name=>{
        const el=root.querySelector('[data-abele-anchor="task:'+folder+'/'+name+'.md"]')
        return {name,present:!!el,titlePainted:!!el?.textContent.includes(name)}
      })
      const dates=[...root.querySelectorAll('.timeline__date')].map(el=>({anchor:el.closest('[data-abele-anchor]')?.dataset.abeleAnchor,text:el.textContent,painted:!!el.textContent.trim(),display:getComputedStyle(el).display,rect:el.getBoundingClientRect().toJSON()}))
      const menus=(window.__e2eHost?.surfaces.menus() ?? [...document.querySelectorAll('.menu')]).map(el=>({text:el.textContent,display:getComputedStyle(el).display,rect:el.getBoundingClientRect().toJSON()}))
      const conditions={menuDismissed:menus.length===0,requiredTitles:required.every(row=>row.titlePainted),onlyFixtureRows:rows.every(row=>row.fixture),datesPainted:dates.every(date=>date.painted)}
      report.readiness={conditions,failedConditions:Object.keys(conditions).filter(key=>!conditions[key]),required,rows,dates,menus,viewport:{width:innerWidth,height:innerHeight},leaf:{id:leaf.id,type:leaf.view.getViewType(),rightSidebar:leaf.getRoot()===app.workspace.rightSplit}}
      return Object.values(conditions).every(Boolean)
    })
    const scroller=${footer} ? leaf.view.containerEl.querySelector('.cm-scroller') : root.closest('.abele-timeline-sidebar')
    const row=()=>root.querySelector('[data-abele-anchor="task:'+folder+'/Sample moving.md"]')
    const dates=()=>[...root.querySelectorAll('.abele-timeline__date-block')].map(x=>x.dataset.abeleAnchor)
    await until('moving row', row)
    const align=()=> { scroller.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:1})); scroller.scrollTop+=row().getBoundingClientRect().top-scroller.getBoundingClientRect().top-240 }
    // The aligned row has stopped moving: same scroll and geometry for six painted frames.
    const settle=async()=> {
      let last, steady=0
      for (let i=0; i<300; i++) {
        const now=JSON.stringify([scroller.scrollTop,scroller.scrollHeight,row()?.getBoundingClientRect().top,dates()])
        steady=now===last ? steady+1 : 0
        if (steady>=6) return
        last=now
        await new Promise(r=>requestAnimationFrame(r))
      }
      throw Error('timeline did not come to rest')
    }
    align(); await settle()
    // Start cancellation from natural scroll range, not compensation left by mounting
    // a short list. Then test that this gesture contributes no spacer of its own.
    scroller.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-1}))
    scroller.scrollTop=0
    scroller.dispatchEvent(new Event('scroll'))
    await until('spacing left by mounting given back', () => !root.querySelector('.abele-timeline__blocks').style.paddingTop && !root.querySelector('.abele-timeline__anchor-space').style.height)
    await settle()
    report.initialState={padding:root.querySelector('.abele-timeline__blocks').style.paddingTop,space:root.querySelector('.abele-timeline__anchor-space').style.height}
    const initial=dates()
    const overdueState=()=>{
      const el=root.querySelector('.abele-timeline__overdue')
      return el ? {visibility:getComputedStyle(el).visibility,height:el.getBoundingClientRect().height} : null
    }
    const layoutState=()=>{
      const el=root.querySelector('.abele-timeline__overdue')
      return {connected:root.isConnected,active:app.workspace.activeLeaf===leaf,visibility:document.visibilityState,ancestors:el?[el,...function*(node){while(node.parentElement){node=node.parentElement;yield node}}(el)].map(node=>({class:node.className,rect:node.getBoundingClientRect().toJSON(),display:getComputedStyle(node).display,visibility:getComputedStyle(node).visibility})):[]}
    }
    report.overdueBefore=overdueState()
    const labels=()=>[...root.querySelectorAll('.timeline__date')].map(el=>({day:el.closest('.abele-timeline__date-block').dataset.abeleAnchor,text:el.textContent,height:el.getBoundingClientRect().height}))
    const shortWeekdays=()=>labels().every(label=>/^(?:(?:Today|Tomorrow|Yesterday) · )?(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{2}\.\d{2}(?:\.\d{4})?$/.test(label.text.trim()))
    const initialLabels=labels()
    report.initialWeekdays=shortWeekdays()
    report.fitsWidth=[...root.querySelectorAll('.timeline__date')].every(el=>el.scrollWidth<=el.clientWidth+1)
    const initialScroll=scroller.scrollTop
    const initialSource=await app.vault.read(app.vault.getAbstractFileByPath(folder+'/Sample moving.md'))
    const edgeBlocks=root.querySelector('.abele-timeline__blocks')
    if(!edgeBlocks)throw Error('timeline edge probe has no task blocks')
    edgeBlocks.setAttribute('data-abele-edge-probe','')
    edgeBlocks.setAttribute('data-abele-settle-probe','')
    cleanups.push(()=>{edgeBlocks.removeAttribute('data-abele-edge-probe');edgeBlocks.removeAttribute('data-abele-settle-probe')})
    const startFrames=[]
    const startAt=performance.now()
    const startGeometry=phase=>{
      const box=el=>{const r=el.getBoundingClientRect();return {class:el.className,anchor:el.dataset.abeleAnchor,top:r.top,height:r.height}}
      const moving=row(), movingTop=moving.getBoundingClientRect().top
      return {phase,at:performance.now()-startAt,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight,clientHeight:scroller.clientHeight,row:box(moving),owner:box(scroller),padding:edgeBlocks.style.paddingTop,space:root.querySelector('.abele-timeline__anchor-space').style.height,held:scroller.classList.contains('abele-timeline__scroll-hold'),above:[...root.querySelectorAll('.abele-timeline__pinned,.abele-timeline__fold,.abele-timeline__date-block,.timeline__date')].filter(el=>el.getBoundingClientRect().top<=movingTop).map(box),edge:JSON.parse(edgeBlocks.dataset.abeleEdgeResult||'null')}
    }
    const startWrites=[]
    const traceStart=event=>startWrites.push({geometry:startGeometry('layout write'),write:event.detail})
    edgeBlocks.addEventListener('abele-settle-trace',traceStart)
    cleanups.push(()=>edgeBlocks.removeEventListener('abele-settle-trace',traceStart))
    await picture('before')
    const r=row().getBoundingClientRect(), x=r.left+r.width/2, y=r.top+10
    const pointer=(type,px,py,target=document)=>target.dispatchEvent(new PointerEvent(type,{bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse',isPrimary:true,button:0,clientX:px,clientY:py}))
    pointer('pointerdown',x,y,row()); pointer('pointermove',x+2,y+2); await wait(100)
    report.threshold=JSON.stringify(dates())===JSON.stringify(initial)
    pointer('pointerup',x+2,y+2)
    const before=row().getBoundingClientRect().top
    startFrames.push(startGeometry('before'))
    pointer('pointerdown',x,y,row()); pointer('pointermove',x,y+12)
    startFrames.push(startGeometry('dispatched'))
    // At least a second of frames, and on until the month is drawn: a busy machine can take
    // longer than that over it. The assertions below still judge what was drawn.
    const startEnd=performance.now()+1000, startLimit=performance.now()+15000
    const expanded=()=>dates().length>=59 && overdueState()?.visibility==='hidden'
    while(performance.now()<startEnd || (!expanded() && performance.now()<startLimit)){await new Promise(r=>requestAnimationFrame(r));startFrames.push(startGeometry('frame'))}
    edgeBlocks.removeEventListener('abele-settle-trace',traceStart)
    report.startFrames=startFrames
    report.startWrites=startWrites
    report.startPointer={x,y:y+12}
    report.range=dates()
    report.overdueDrag=overdueState()
    report.startAnchor=[before,row().getBoundingClientRect().top]
    if (report.range.length < 20) return JSON.stringify(report)
    report.weekdays=shortWeekdays()
    report.stableLabels=initialLabels.every(before=>labels().some(after=>after.day===before.day && after.text===before.text && Math.abs(after.height-before.height)<=1))
    await picture('drag')
    // The month brings the folded past back, but not what the completed switch hides.
    report.hiddenVisible=!root.querySelector('[data-abele-anchor="task:'+folder+'/Sample completed.md"]') && !!root.querySelector('[data-abele-anchor="task:'+folder+'/Sample past.md"]')
    const usableBottom=()=>Math.min(scroller.getBoundingClientRect().bottom,...[...document.querySelectorAll('.mobile-navbar,.mobile-toolbar')].flatMap(el=>{const r=el.getBoundingClientRect();return r.height && r.top>scroller.getBoundingClientRect().top && r.top<scroller.getBoundingClientRect().bottom?[r.top]:[]}))
    const productBand=()=>{
      edgeBlocks.dispatchEvent(new Event('abele-edge-probe'))
      const product=JSON.parse(edgeBlocks.getAttribute('data-abele-edge-result')||'null')
      if(!Number.isFinite(product?.bounds?.bottom))throw Error('timeline edge probe has no usable bottom: '+JSON.stringify(product))
      return product
    }
    const syntheticBand=productBand()
    const edge=syntheticBand.bounds.bottom-8
    report.syntheticEdgeBand=syntheticBand.bounds
    pointer('pointermove',x,edge); const start=scroller.scrollTop
    await wait(100); report.edgeDelay=scroller.scrollTop-start
    await wait(500)
    await until('scrolling at the lower edge', () => scroller.scrollTop!==start)
    report.edgeScroll=scroller.scrollTop-start
    pointer('pointermove',x,scroller.getBoundingClientRect().top+240); const stopped=scroller.scrollTop
    await wait(300); report.edgeStopped=scroller.scrollTop-stopped
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    await until('the cancelled drag put back', () => JSON.stringify(dates())===JSON.stringify(initial) && !document.querySelector('.abele-timeline__drag-card') &&
      !root.querySelector('.abele-timeline__blocks').style.paddingTop && !root.querySelector('.abele-timeline__anchor-space').style.height)
    // Long enough for a write that must not come.
    await wait(1000)
    await settle()
    report.cancelled=JSON.stringify(dates())===JSON.stringify(initial) && (await app.vault.read(app.vault.getAbstractFileByPath(folder+'/Sample moving.md')))===initialSource
    report.overdueCancel=overdueState()
    if(report.overdueCancel?.height!==report.overdueBefore?.height)report.cancelLayout=layoutState()
    report.cancelState={ padding:root.querySelector('.abele-timeline__blocks').style.paddingTop, space:root.querySelector('.abele-timeline__anchor-space').style.height, ghost:!!document.querySelector('.abele-timeline__drag-card'), source:!!root.querySelector('.abele-timeline__drag-source'), dragging:!!root.querySelector('.abele-timeline__dragging'), target:!!root.querySelector('.abele-timeline__drop-target'), scroll:[initialScroll,scroller.scrollTop] }
    app.workspace.setActiveLeaf(leaf,{focus:true})
    await wait(200)
    await picture('cancel')
    align(); await settle()
    const a=row().getBoundingClientRect(), ax=a.left+a.width/2, ay=a.top+10
    pointer('pointerdown',ax,ay,row()); pointer('pointermove',ax,ay+12)
    await until('the month drawn for the drop', () => dates().length>=59 && root.querySelector('[data-abele-anchor="date:'+day(1)+'"]'))
    await settle()
    const target=root.querySelector('[data-abele-anchor="date:'+day(1)+'"]')
    const t=target.getBoundingClientRect(), ty=t.top+Math.min(15,t.height/2)
    pointer('pointermove',ax,ty); await wait(100)
    const ghost=document.querySelector('.abele-timeline__drag-card')
    report.dropTop=ghost?.getBoundingClientRect().top
    pointer('pointerup',ax,ty)
    const dropFrames=[]
    const dropStarted=performance.now()
    // The write, the metadata and the folding of the month each take their own time.
    const written=(name,offset)=>app.metadataCache.getFileCache(app.vault.getAbstractFileByPath(folder+'/'+name+'.md'))?.frontmatter?.date===day(offset)
    const dropDone=()=>{const state=JSON.parse(edgeBlocks.getAttribute('data-abele-settle-result')||'null');return state?.phase==='settled' && state.at>=dropStarted && written('Sample moving',1) && dates().length===2 }
    while(performance.now()-dropStarted<1400 || (!dropDone() && performance.now()-dropStarted<15000)){
      await new Promise(resolve=>requestAnimationFrame(resolve))
      dropFrames.push({top:row()?.getBoundingClientRect().top,transition:!!root.querySelector('.abele-timeline__settling-leading,.abele-timeline__settling-trailing')})
    }
    const positions=[report.dropTop,...dropFrames.map(frame=>frame.top)].filter(Number.isFinite)
    const steps=positions.slice(1).map((top,index)=>Math.abs(top-positions[index]))
    report.dropMotion={transitionSeen:dropFrames.some(frame=>frame.transition),maxFrameJump:Math.max(0,...steps),totalTravel:steps.reduce((total,step)=>total+step,0),frames:dropFrames.length}
    report.dropSettle=JSON.parse(edgeBlocks.getAttribute('data-abele-settle-result')||'null')
    if(report.dropSettle)report.dropSettle.lastResizeAgo=performance.now()-report.dropSettle.lastResizeAt
    report.dropAnchor=[report.dropTop,row()?.getBoundingClientRect().top]
    report.dropState={padding:root.querySelector('.abele-timeline__blocks').style.paddingTop,space:root.querySelector('.abele-timeline__anchor-space').style.height,visible:!!row() && row().getBoundingClientRect().bottom>scroller.getBoundingClientRect().top && row().getBoundingClientRect().top<scroller.getBoundingClientRect().bottom}
    await picture('drop')
    report.written=written('Sample moving',1)
    report.overdueDrop=overdueState()
    report.extraGone=dates().length===2 && !root.querySelector('[data-abele-anchor="task:'+folder+'/Sample completed.md"]') && !root.querySelector('[data-abele-anchor="task:'+folder+'/Sample past.md"]')
    // Exercise the real WebKit touch path: a fast swipe scrolls, a held swipe drags.
    if (window.__e2eHost) {
      const nativePoint=async()=>{
        let last='',stable=0,point
        await until('native row hit and stable geometry', ()=>{
          const r=row().getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+10),hit=document.elementFromPoint(x,y)
          const signature=JSON.stringify([r.x,r.y,r.width,r.height]),reachable=row().contains(hit)&&y>=0&&y<usableBottom()
          stable=reachable&&signature===last?stable+1:0;last=signature;point={x,y,rect:r.toJSON(),hit:hit?.className}
          return stable>=5
        })
        return point
      }
      const recordTouch=e=>report.events.push({phase:report.phase,type:e.type,at:performance.now(),cancelable:e.cancelable,prevented:e.defaultPrevented,x:e.touches?.[0]?.clientX,y:e.touches?.[0]?.clientY,target:e.target.className})
      for(const type of ['touchstart','touchmove','touchend','touchcancel','pointercancel','lostpointercapture']){
        document.addEventListener(type,recordTouch,true)
        cleanups.push(()=>document.removeEventListener(type,recordTouch,true))
      }
      if ((document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) ||
          document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)
        document.activeElement.blur()
      await until('phone visible and keyboard closed', () => {
        const nativeKeyboard=parseFloat(getComputedStyle(document.body).getPropertyValue('--keyboard-height'))||0
        const visualKeyboard=visualViewport ? Math.max(0,innerHeight-visualViewport.height-visualViewport.offsetTop) : 0
        const active=document.activeElement
        const typing=!!active && (active.matches('input,textarea') || active.isContentEditable)
        report.nativeReadiness={visibility:document.visibilityState,focused:document.hasFocus(),
          activeLeaf:app.workspace.activeLeaf===leaf,activeTag:active?.tagName,
          nativeKeyboard,visualKeyboard,typing}
        // WebKit can report document focus as false while the app is visible and taking touches.
        return document.visibilityState==='visible' && Math.max(nativeKeyboard,visualKeyboard)<=1 && !typing
      })
      align(); await settle()
      const b=row().getBoundingClientRect(), bx=b.left+b.width/2, by=b.top+10
      let expanded=false, nativeStart, sourceBefore
      let nativeOverdueHidden=false
      const observer=new MutationObserver(()=>{
        if(dates().length>20) expanded=true
        if(dates().length>20 && overdueState()?.visibility==='hidden') nativeOverdueHidden=true
        const ghost=document.querySelector('.abele-timeline__drag-card')
        if(ghost && sourceBefore!==undefined && nativeStart===undefined) nativeStart=[sourceBefore,ghost.getBoundingClientRect().top]
      })
      observer.observe(root,{childList:true,subtree:true})
      cleanups.push(()=>observer.disconnect())
      report.phase='native fast swipe';const fast=await nativePoint()
      await window.__e2eHost.swipe(fast.x,fast.y,fast.x,fast.y-100,{velocity:500})
      await wait(700); report.nativeSwipe=!expanded
      align(); await settle()
      const c=row().getBoundingClientRect()
      const nativeTarget=root.querySelector('[data-abele-anchor="date:'+day(2)+'"]').getBoundingClientRect()
      let nativeEnd
      sourceBefore=c.top
      // Measure the source immediately before the intent-crossing touchmove, not before
      // the long press (native navigation may settle meanwhile). Verify painted geometry.
      const beforeMove=()=> { if(!document.querySelector('.abele-timeline__drag-card')) sourceBefore=row().getBoundingClientRect().top }
      document.addEventListener('touchmove',beforeMove,true)
      cleanups.push(()=>document.removeEventListener('touchmove',beforeMove,true))
      const record=()=> { const g=document.querySelector('.abele-timeline__drag-card'); if(g) nativeEnd=g.getBoundingClientRect().top }
      document.addEventListener('touchend',record,true)
      cleanups.push(()=>document.removeEventListener('touchend',record,true))
      const nativeTrace={frames:[],paths:[]}
      let traceStarted=0,traceDone=Promise.resolve()
      const tracePath=event=>{
        if(traceStarted)nativeTrace.paths.push({t:performance.now()-traceStarted,...event.detail})
      }
      edgeBlocks.addEventListener('abele-settle-trace',tracePath)
      cleanups.push(()=>edgeBlocks.removeEventListener('abele-settle-trace',tracePath))
      const startTrace=()=>{
        if(report.phase!=='native held drag' || traceStarted || !document.querySelector('.abele-timeline__drag-card'))return
        traceStarted=performance.now()
        traceDone=new Promise(resolve=>{
          const frame=()=>{
            const space=root.querySelector('.abele-timeline__anchor-space')
            const task=row(),blocks=root.querySelector('.abele-timeline__blocks')
            const state=JSON.parse(blocks?.getAttribute('data-abele-settle-result')||'null')
            nativeTrace.frames.push({t:performance.now()-traceStarted,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight,clientHeight:scroller.clientHeight,
              padding:blocks?.style.paddingTop,computedPadding:blocks?getComputedStyle(blocks).paddingTop:null,
              space:space?.style.height,computedSpace:space?getComputedStyle(space).height:null,
              rowTop:task?.getBoundingClientRect().top,ghostTop:document.querySelector('.abele-timeline__drag-card')?.getBoundingClientRect().top,
              phase:state?.phase,finishPending:state?.finishPending,settling:state?.settling,anchored:state?.anchored,leadingSpace:state?.leadingSpace})
            if(performance.now()-traceStarted<1500)requestAnimationFrame(frame)
            else resolve()
          }
          requestAnimationFrame(frame)
        })
      }
      document.addEventListener('touchend',startTrace,true)
      cleanups.push(()=>document.removeEventListener('touchend',startTrace,true))
      expanded=false
      report.phase='native held drag';const held=await nativePoint()
      await window.__e2eHost.swipe(held.x,held.y,held.x,nativeTarget.top+15,{hold:0.65,velocity:100})
      document.removeEventListener('touchend',record,true); document.removeEventListener('touchend',startTrace,true); document.removeEventListener('touchmove',beforeMove,true); observer.disconnect(); await wait(1200); await traceDone
      if(expanded) await until('the native drop written and folded', () => written('Sample moving',2) && dates().length<20)
      report.nativeDropTrace=nativeTrace
      report.nativeWritten=written('Sample moving',2)
      report.nativeDrag=expanded
      if(!expanded)report.nativeLayout=layoutState()
      report.nativeOverdueHidden=nativeOverdueHidden
      report.nativeOverdueRestored=overdueState()?.visibility==='visible'
      report.nativeStart=nativeStart
      report.nativeDrop=[nativeEnd,row()?.getBoundingClientRect().top]
      const nativeSpace=root.querySelector('.abele-timeline__anchor-space')
      report.nativeDropState={padding:root.querySelector('.abele-timeline__blocks').style.paddingTop,space:nativeSpace.style.height,
        scrollTop:scroller.scrollTop,naturalEnd:Math.max(0,scroller.scrollHeight-scroller.clientHeight-nativeSpace.getBoundingClientRect().height)}
      align(); await settle()
      // A footer at the end of a short note can already be at its scroll limit when
      // expansion inserts the preceding month. Leave room below this fixture for the
      // edge gesture to prove scrolling rather than merely reaching the limit.
      if (${footer}) {
        const edgeRoom=document.createElement('div')
        edgeRoom.style.height='400px'
        edgeRoom.setAttribute('aria-hidden','true')
        root.after(edgeRoom)
        cleanups.push(()=>edgeRoom.remove())
      }
      // The timeline chooses its nearest scrollable ancestor, which need not be the
      // editor scroller used above to position the fixture.
      let scrollOwner=root.parentElement
      while(scrollOwner && !/auto|scroll/.test(getComputedStyle(scrollOwner).overflowY)) scrollOwner=scrollOwner.parentElement
      scrollOwner??=root.parentElement
      const productBefore=productBand()
      const edgeBottom=productBefore.bounds.bottom
      const edgeY=edgeBottom-12
      const scrollTopBefore=scrollOwner.scrollTop
      let edgeStart, edgePeak, edgeRange, dragInZone=0
      const nearEdge=e=>{
        const product=JSON.parse(edgeBlocks.getAttribute('data-abele-edge-result')||'null')
        const activationBottom=product?.bounds?.activationBottom??edgeBottom
        const bottom=product?.bounds?.bottom??edgeBottom
        const touchY=e.touches[0]?.clientY
        if(!document.querySelector('.abele-timeline__drag-card') || touchY<=activationBottom-48 || touchY>bottom) return
        // Range expansion can move the owner before the finger reaches this zone.
        // Count only scrolling after the first in-zone sample of the active drag.
        if(edgeStart===undefined){
          edgeStart=scrollOwner.scrollTop
          edgeRange={scrollHeight:scrollOwner.scrollHeight,clientHeight:scrollOwner.clientHeight,
            maxScrollTop:Math.max(0,scrollOwner.scrollHeight-scrollOwner.clientHeight)}
        }
        edgePeak=Math.max(edgePeak??edgeStart,scrollOwner.scrollTop)
        dragInZone++
      }
      const edgeEnd=()=>{
        if(edgeStart!==undefined && document.querySelector('.abele-timeline__drag-card'))
          edgePeak=Math.max(edgePeak,scrollOwner.scrollTop)
      }
      document.addEventListener('touchmove',nearEdge,true)
      document.addEventListener('touchend',edgeEnd,true)
      cleanups.push(()=>document.removeEventListener('touchmove',nearEdge,true))
      cleanups.push(()=>document.removeEventListener('touchend',edgeEnd,true))
      report.phase='native edge drag';const near=await nativePoint()
      report.nativeEdgeGeometry={point:{x:near.x,startY:near.y,endY:edgeY},zone:{top:edgeBottom-48,bottom:edgeBottom},
        productBefore,
        owner:{tag:scrollOwner.tagName,className:scrollOwner.className,box:scrollOwner.getBoundingClientRect().toJSON(),
          scrollHeight:scrollOwner.scrollHeight,clientHeight:scrollOwner.clientHeight},
        fixtureScroller:{tag:scroller.tagName,className:scroller.className,box:scroller.getBoundingClientRect().toJSON()},
        sameScroller:scrollOwner===scroller,scrollTopBefore}
      const nativeEdgeStarted=performance.now()
      await window.__e2eHost.swipe(near.x,near.y,near.x,edgeY,{hold:0.65,velocity:60})
      report.nativeEdgeGeometry.productProbe=JSON.parse(edgeBlocks.getAttribute('data-abele-edge-result')||'null')
      document.removeEventListener('touchmove',nearEdge,true)
      document.removeEventListener('touchend',edgeEnd,true)
      report.nativeEdgeGeometry.scrollTopAfter=scrollOwner.scrollTop
      report.nativeEdgeGeometry.scrollTopAtEdge=edgeStart
      report.nativeEdgeGeometry.rangeAtEdge=edgeRange
      report.nativeEdgeGeometry.roomAtEdge=edgeRange ? edgeRange.maxScrollTop-edgeStart : 0
      report.nativeEdgeGeometry.scrollTopPeak=edgePeak
      report.nativeEdgeGeometry.dragInZone=dragInZone
      report.nativeEdgeScroll=edgeStart===undefined ? 0 : edgePeak-edgeStart
      // Persistence can finish after the native gesture. Observe the completed settlement,
      // including its bounded hold and animation, instead of sampling at a fixed instant.
      await until('native edge-drop settlement', () => {
        const blocks=root.querySelector('.abele-timeline__blocks')
        const space=root.querySelector('.abele-timeline__anchor-space')
        const settled=JSON.parse(edgeBlocks.getAttribute('data-abele-settle-result')||'null')
        return settled?.phase==='settled' && settled.at>=nativeEdgeStarted &&
          !document.querySelector('.abele-timeline__drag-card') &&
          !blocks.style.paddingTop && !space.style.height
      })
      report.nativeEdgeEnded=!document.querySelector('.abele-timeline__drag-card')
      report.nativeEdgeState={padding:root.querySelector('.abele-timeline__blocks').style.paddingTop,space:root.querySelector('.abele-timeline__anchor-space').style.height}
      await window.__e2eHost.shot(${JSON.stringify(shots)}+'/'+(${footer}?'footer':'sidebar')+'.png')
    }
    return JSON.stringify(report)
  } catch(error) {
    throw Error(String(error)+'; timeline delivery='+JSON.stringify(report))
  } finally {
    const errors=[]
    const attempt=async(label,fn)=>{try{await fn()}catch(error){errors.push(label+': '+String(error))}}
    for(const cleanup of cleanups) await attempt('listener cleanup',cleanup)
    await attempt('dismiss gesture',()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
    // Flush cancellation and its layout rollback before removing the owned view.
    await attempt('settle gesture cleanup',()=>wait(0))
    await attempt('restore measured pane',()=>restoreMeasuredLayout?.())
    if(leaf) {
      await attempt('close fixture view',()=>(${closeFixtureLeaves.toString()})([leaf]))
      // A failed save or empty transition must never leave the owned view mounted.
      await attempt('detach fixture leaf',()=>{
        let mounted=false
        app.workspace.iterateAllLeaves(candidate=>{if(candidate===leaf)mounted=true})
        if(mounted)leaf.detach()
      })
    }
    await attempt('restore layout',()=>app.workspace.changeLayout(layout))
    // Layout restoration can recreate a leaf with the same id. Remove only our view.
    await attempt('remove restored fixture view',async()=>{
      const restored=[]
      app.workspace.iterateAllLeaves(candidate=>{if(candidate.id===leaf?.id && candidate.view.getViewType()==='abele-timeline-sidebar-view')restored.push(candidate)})
      for(const candidate of restored){try{await candidate.setViewState({type:'empty'})}finally{candidate.detach()}}
    })
    await attempt('restore focus',()=>{if(previousLeaf?.view?.containerEl.isConnected)app.workspace.setActiveLeaf(previousLeaf,{focus:true})})
    await attempt('delete fixture',async()=>{const dir=owned && app.vault.getAbstractFileByPath(folder);if(dir)await app.vault.delete(dir,true)})
    await attempt('save restored layout',()=>app.workspace.requestSaveLayout.run())
    if(errors.length)throw Error('timeline cleanup: '+errors.join('; ')+'; timeline delivery='+JSON.stringify(report))
  }
})()`

describe.skipIf(!available)('timeline drag in native scroll panes', () => {
  let originalSize: number[] = []
  let originalMobile = false
  afterEach(async () => {
    // A failed assertion must not pass a stale WebKit gesture/page to the next file.
    // Native swipes are atomic driver calls; this also clears page-owned timers/listeners.
    if (onPhone()) await reloadApp('window.location.reload()')
  })
  beforeAll(async () => {
    if (!onPhone()) {
      originalSize = JSON.parse(
        evalRaw("require('@electron/remote').getCurrentWindow().getContentSize()")
      )
      originalMobile = evalRaw("document.body.classList.contains('is-mobile')") === 'true'
    }
    await reloadApp('app.emulateMobile(false)')
    // Both native cases need the same fresh-page boundary, including the first
    // case after another file's gestures.
    if (onPhone()) await reloadApp('window.location.reload()')
  })
  afterAll(async () => {
    if (!onPhone()) {
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${originalSize[0]},${originalSize[1]})`
      )
      await reloadApp(`app.emulateMobile(${originalMobile})`)
    }
  })
  it.each(
    onPhone()
      ? [
          [false, false],
          [true, false],
        ]
      : [
          [false, false],
          [true, false],
          [false, true],
          [true, true],
        ]
  )(
    'anchors expansion and drop, scrolls only near an edge and restores filters (footer=%s, mobile=%s)',
    async (footer, mobile) => {
      if (!onPhone()) {
        evalRaw(
          `require('@electron/remote').getCurrentWindow().setContentSize(${mobile ? '390,844' : originalSize.join(',')})`
        )
        await reloadApp(`app.emulateMobile(${mobile})`)
      }
      const raw = await evalLong(probe(footer), 120_000)
      if (raw.startsWith('Error:')) throw new Error(raw)
      const result = JSON.parse(raw)
      console.log(JSON.stringify(result))
      expect(result.initialState).toEqual({ padding: '', space: '' })
      expect(result.threshold).toBe(true)
      expect(result.overdueBefore.visibility).toBe('visible')
      expect(result.overdueDrag.visibility).toBe('hidden')
      expect(result.overdueDrag.height).toBe(result.overdueBefore.height)
      expect(result.overdueCancel).toEqual(result.overdueBefore)
      expect(result.overdueDrop).toEqual(result.overdueBefore)
      expect(result.range.length).toBeGreaterThanOrEqual(59)
      expect(result.range.length).toBeLessThanOrEqual(63)
      expect(Math.abs(result.startAnchor[1] - result.startAnchor[0])).toBeLessThanOrEqual(1)
      expect(result.hiddenVisible).toBe(true)
      expect(result.edgeDelay).toBe(0)
      expect(result.edgeScroll).toBeGreaterThan(0)
      expect(result.edgeStopped).toBe(0)
      expect(result.cancelled).toBe(true)
      expect(result.cancelState).toMatchObject({
        padding: '',
        space: '',
        ghost: false,
        source: false,
        dragging: false,
        target: false,
      })
      expect(
        Math.abs(result.cancelState.scroll[1] - result.cancelState.scroll[0])
      ).toBeLessThanOrEqual(1)
      expect(result.initialWeekdays).toBe(true)
      expect(result.fitsWidth).toBe(true)
      expect(result.weekdays).toBe(true)
      expect(result.stableLabels).toBe(true)
      expect(result.written).toBe(true)
      expect(result.dropMotion.frames).toBeGreaterThan(10)
      if (Math.abs(result.dropAnchor[1] - result.dropAnchor[0]) > 4)
        expect(result.dropMotion.transitionSeen).toBe(true)
      // A single-frame displacement must remain a small part of the full collapse;
      // merely observing the transition class also passes when the row has jumped.
      expect(result.dropMotion.maxFrameJump).toBeLessThanOrEqual(
        Math.max(16, result.dropMotion.totalTravel * 0.25)
      )
      expect(result.dropState, JSON.stringify(result.dropSettle)).toMatchObject({
        padding: '',
        visible: true,
      })
      expect(result.extraGone).toBe(true)
      if (result.nativeSwipe !== undefined) {
        expect(result.nativeDropState.padding).toBe('')
        if (result.nativeDropState.space)
          expect(result.nativeDropState.scrollTop).toBeGreaterThan(
            result.nativeDropState.naturalEnd
          )
        expect(result.nativeEdgeState).toEqual({ padding: '', space: '' })
        const edge = result.nativeEdgeGeometry
        expect(edge.productBefore.bounds.inset, JSON.stringify(edge)).toBeGreaterThan(0)
        expect(edge.point.endY, JSON.stringify(edge)).toBeGreaterThan(
          edge.productProbe.bounds.activationBottom - 48
        )
        expect(edge.point.endY, JSON.stringify(edge)).toBeLessThanOrEqual(
          edge.productProbe.bounds.bottom
        )
        expect(result.nativeSwipe).toBe(true)
        expect(result.nativeDrag).toBe(true)
        expect(result.nativeOverdueHidden).toBe(true)
        expect(result.nativeOverdueRestored).toBe(true)
        expect(result.nativeWritten).toBe(true)
        expect(
          result.nativeEdgeGeometry.dragInZone,
          JSON.stringify(result.nativeEdgeGeometry)
        ).toBeGreaterThan(0)
        expect(
          result.nativeEdgeGeometry.roomAtEdge,
          JSON.stringify(result.nativeEdgeGeometry)
        ).toBeGreaterThan(50)
        expect(result.nativeEdgeScroll, JSON.stringify(result.nativeEdgeGeometry)).toBeGreaterThan(
          0
        )
        expect(result.nativeEdgeEnded).toBe(true)
        expect(Math.abs(result.nativeStart[1] - result.nativeStart[0])).toBeLessThanOrEqual(1)
        expect(
          Math.abs(result.nativeDrop[1] - result.nativeDrop[0]),
          JSON.stringify(result.nativeDropTrace)
        ).toBeLessThanOrEqual(1)
      }
    },
    180_000
  )
})
