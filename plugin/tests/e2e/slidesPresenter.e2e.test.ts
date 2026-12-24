import { randomUUID } from 'node:crypto'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  evalJson,
  evalLong,
  evalRaw,
  hasTestApi,
  isObsidianRunning,
  reloadApp,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { RESTORE_PHONE_SCRIPT } from './helpers/phoneState'

targets('desktop', 'phone')
/** An attempt cut short leaves its fixture behind; the next one must not meet it. */
const RUN_ID = randomUUID().slice(0, 8)

const available = isObsidianRunning() && hasTestApi()
const resultJson = (raw: string) => {
  if (raw.startsWith('Error:')) throw new Error(raw)
  return JSON.parse(raw)
}
const PATH = `sample-presenter-deck-${RUN_ID}.md`
const SHOTS = shotDir('abele-presenter')
const SOURCE =
  '---\ntype: presentation\ntransition: fade\n---\n::slide{steps}::\n# First\n- One\n  - Nested\n- Two\n\n> [!notes]\n> Private cue\n---\n# Second\n\n> [!notes]\n> Second cue\n---\n# Third'
let layout: unknown
let emulated = false
let minimum: number[] = []

beforeAll(async () => {
  if (!available) return
  layout = evalJson('app.workspace.getLayout()')
  if (!onPhone())
    minimum = evalJson("require('@electron/remote').getCurrentWindow().getMinimumSize()")
  expect(
    await evalLong(`(async()=>{
    if(app.vault.getAbstractFileByPath(${JSON.stringify(PATH)}))throw Error('sample fixture already exists')
    const file=await app.vault.create(${JSON.stringify(PATH)},${JSON.stringify(SOURCE)})
    const leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(file);return leaf.view.getViewType()
  })()`)
  ).toBe('abele-deck')
})
afterAll(async () => {
  if (!available) return
  if (emulated) {
    // Close the mobile fixture before saving/leaving its separate layout, not only after
    // desktop restoration. Otherwise the saved mobile layout resurrects this deck next time.
    evalRaw(`(() => {
      for (const leaf of app.workspace.getLeavesOfType('abele-deck')) if (leaf.view.file?.path === ${JSON.stringify(PATH)}) leaf.detach()
      return 'closed'
    })()`)
    await reloadApp('app.emulateMobile(false)')
  }
  evalRaw(`(async()=>{
    for(const leaf of app.workspace.getLeavesOfType('abele-deck'))if(leaf.view.file?.path===${JSON.stringify(PATH)})leaf.detach()
    const file=app.vault.getAbstractFileByPath(${JSON.stringify(PATH)});if(file)await app.vault.delete(file)
    await app.workspace.changeLayout(${JSON.stringify(layout)})
    ${minimum.length ? `require('@electron/remote').getCurrentWindow().setMinimumSize(${minimum[0]},${minimum[1]})` : ''}
    return true
  })()`)
})
const PRELUDE = `
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const until=async(fn,ms=5000)=>{const end=Date.now()+ms;while(Date.now()<end){if(fn())return true;await wait(50)}return false}
  const leaf=app.workspace.getLeavesOfType('abele-deck').find(l=>l.view.file?.path===${JSON.stringify(PATH)} && l.view.presenter)
    || [app.workspace.getMostRecentLeaf(),...app.workspace.getLeavesOfType('abele-deck')].find(l=>l?.view.file?.path===${JSON.stringify(PATH)} && l.view.getViewType()==='abele-deck')
  const view=leaf.view;await view.viewer.ready
  const picture=async(name,doc=document)=>{
    await Promise.race([new Promise(r=>doc.defaultView.requestAnimationFrame(()=>doc.defaultView.requestAnimationFrame(r))),wait(3000).then(()=>{throw Error('window not drawing')})])
    const path=${JSON.stringify(SHOTS)}+'/'+name+'.png'
    if(window.__e2eHost)return await window.__e2eHost.shot(path)
    const fs=require('fs');fs.mkdirSync(${JSON.stringify(SHOTS)},{recursive:true})
    fs.writeFileSync(path,(await doc.defaultView.require('@electron/remote').getCurrentWindow().capturePage()).toPNG())
    return path
  }
`

describe.skipIf(!available)('shared presenter show', () => {
  it.skipIf(onPhone())(
    'opens an audience popout, synchronizes real clicker keys and ends from either window',
    async () => {
      const r = resultJson(
        await evalLong(`(async()=>{${PRELUDE}
      await view.viewer.go(0)
      await view.startPresenter()
      const attached=[]
      let reopened
      try {
        const presenter=view.presenter,show=view.show
        const audience=app.workspace.getLeavesOfType('abele-deck').find(l=>l!==leaf && l.view.show===show)
        const viewer=audience.view.viewer,doc=viewer.root.ownerDocument
        const active=()=>viewer.viewport.querySelector('.abele-slide:not([hidden])')
        const result={otherDocument:doc!==document,notes:presenter.notes.textContent.includes('Private cue'),privateAudience:viewer.root.textContent.includes('Private cue'),current:presenter.current.index,next:presenter.next.index,fragments:active().querySelectorAll('.abele-slide-fragment').length,transition:active().dataset.transition}
        const press=async(doc,key,code,n)=>{
          doc.defaultView.require('@electron/remote').getCurrentWindow().focus()
          if(!await until(()=>doc.hasFocus()))throw Error('keyboard target window did not gain focus')
          const cdp=doc.defaultView.require('@electron/remote').getCurrentWebContents().debugger
          if(!cdp.isAttached()){cdp.attach('1.3');attached.push(doc.defaultView.require('@electron/remote').getCurrentWindow().id)}
          await nativeInputCommand(cdp, 'Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n})
          await nativeInputCommand(cdp, 'Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n})
        }
        const native=doc.defaultView.require('@electron/remote').getCurrentWindow()
        result.movable=!native.isFullScreen() && !native.isSimpleFullScreen()
        const fullscreen=[...viewer.toolbar.querySelectorAll('button')].find(b=>b.textContent==='Fullscreen')
        const cdp=doc.defaultView.require('@electron/remote').getCurrentWebContents().debugger
        if(!cdp.isAttached()){cdp.attach('1.3');attached.push(doc.defaultView.require('@electron/remote').getCurrentWindow().id)}
        const clickContent=async()=>{
          const b=active().getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2
          await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
          await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})
        }
        await clickContent()
        await press(doc,'ArrowRight','ArrowRight',39)
        // Key delivery can finish before the show handles it; await the actual outcome.
        result.windowedKey=await until(()=>show.index===0 && show.step===1)
        await press(doc,'ArrowLeft','ArrowLeft',37)
        if(!await until(()=>show.index===0 && show.step===0))throw Error('windowed audience did not navigate back')
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:doc.defaultView.innerWidth/2,y:10})
        if(!await until(()=>doc.defaultView.getComputedStyle(viewer.toolbar).visibility==='visible'))throw Error('audience controls did not reveal at the top strip')
        const box=fullscreen.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})
        if(!await until(()=>native.isFullScreen() || native.isSimpleFullScreen()))throw Error('audience did not enter fullscreen')
        const content=active().querySelector('.abele-slide-content')
        const style=doc.defaultView.getComputedStyle(content)
        result.animation=style.animationName
        result.duration=style.animationDuration
        try {
          await cdp.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
          result.reduced=doc.defaultView.getComputedStyle(content).animationName
        } finally {await cdp.sendCommand('Emulation.setEmulatedMedia',{features:[]})}
        presenter.root.focus()
        await press(document,'ArrowRight','ArrowRight',39)
        result.first=await until(()=>show.index===0 && show.step===1 && active().querySelectorAll('.abele-slide-fragment-hidden').length===1)
        await clickContent()
        await press(doc,' ','Space',32)
        result.second=await until(()=>show.index===0 && show.step===2)
        await press(doc,'PageDown','PageDown',34)
        if(!await until(()=>show.index===1))throw Error('PageDown did not advance show')
        await presenter.ready;await viewer.ready
        result.paged=show.index===1 && presenter.current.index===1 && viewer.index===1 && presenter.notes.textContent.includes('Second cue')
        await press(doc,'PageUp','PageUp',33)
        result.reverse=await until(()=>show.index===0 && show.step===2)
        const source=app.workspace.createLeafBySplit(leaf,'vertical')
        await source.openFile(view.file,{state:{abeleDeckSource:true,mode:'source'}})
        source.view.editor.setValue(source.view.editor.getValue().replace('Private cue','Edited cue').replace('# First','# Edited'))
        result.edited=await until(()=>presenter.notes.textContent.includes('Edited cue') && active().textContent.includes('Edited') && presenter.current.viewport.textContent.includes('Edited'))
        result.editPosition=show.index===0 && show.step===2
        source.view.editor.setValue(${JSON.stringify(SOURCE)})
        if(!await until(()=>presenter.notes.textContent.includes('Private cue') && active().textContent.includes('First')))throw Error('source did not restore')
        source.detach()
        await wait(350)
        result.presenterShot=await picture('desktop-presenter')
        await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x:doc.defaultView.innerWidth/2,y:doc.defaultView.innerHeight/2})
        // Wait for timer settlement instead of sampling one frame after a fixed delay.
        result.audienceHidden=await until(()=>doc.defaultView.getComputedStyle(viewer.toolbar).visibility==='hidden')
        result.audienceShot=await picture('desktop-audience',doc)
        result.fullscreen=doc.defaultView.require('@electron/remote').getCurrentWindow().isSimpleFullScreen() || doc.defaultView.require('@electron/remote').getCurrentWindow().isFullScreen()
        doc.defaultView.require('@electron/remote').getCurrentWindow().close()
        result.closed=await until(()=>show.ended && !view.presenter && !view.viewer.root.hidden)
        await view.startPresenter()
        const second=view.show
        leaf.detach()
        result.presenterClosed=await until(()=>second.ended && !app.workspace.getLeavesOfType('abele-deck').some(l=>l.view.show===second))
        // Escape must end the show from the audience, both with and without native fullscreen.
        reopened=(${createFixtureTab})(app.workspace);await reopened.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(PATH)}))
        result.escape=[]
        for(const fullscreen of [false,true]){
          await reopened.view.startPresenter()
          const session=reopened.view.show
          const a=app.workspace.getLeavesOfType('abele-deck').find(l=>l!==reopened && l.view.show===session)
          const av=a.view.viewer,ad=av.root.ownerDocument
          if(fullscreen)await av.present(true)
          await av.ready
          const audienceWindow=ad.defaultView.require('@electron/remote').getCurrentWindow()
          if(!await until(()=>!audienceWindow.isDestroyed()&&audienceWindow.isVisible()&&(!fullscreen||audienceWindow.isFullScreen()||audienceWindow.isSimpleFullScreen()),10000))throw Error('audience window did not become ready')
          const acdp=ad.defaultView.require('@electron/remote').getCurrentWebContents().debugger
          // The presenter takes focus back while its popout starts; reacquire it after
          // the native show/fullscreen transition has finished.
          if(!await until(()=>{if(ad.hasFocus())return true;audienceWindow.focus();return false},10000))throw Error('audience window did not gain focus after native readiness')
          if(!acdp.isAttached()){acdp.attach('1.3');attached.push(ad.defaultView.require('@electron/remote').getCurrentWindow().id)}
          const b=av.viewport.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2
          await nativeInputCommand(acdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
          await nativeInputCommand(acdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})
          // keydown closes the audience context, so keyUp cannot be sent through its proxy.
          await nativeInputCommand(acdp, 'Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,nativeVirtualKeyCode:27},ad.defaultView.require('@electron/remote').getCurrentWebContents()).catch(()=>{})
          result.escape.push(await until(()=>session.ended && !reopened.view.presenter))
        }
        reopened.detach();reopened=null
        return JSON.stringify(result)
      } finally {
        reopened?.view.show?.end()
        reopened?.detach()
        view.show?.end()
        // Audience close intentionally releases its context. Do not invoke a debugger
        // proxy owned by that dead document during cleanup; resolve live windows here.
        for(const id of attached) {
          const win=require('@electron/remote').BrowserWindow.fromId(id)
          if(win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
            const cdp=win.webContents.debugger
            if(cdp.isAttached())cdp.detach()
          }
        }
      }
    })()`)
      )
      expect(r.otherDocument).toBe(true)
      expect(r.notes).toBe(true)
      expect(r.privateAudience).toBe(false)
      expect([r.current, r.next, r.fragments, r.transition]).toEqual([0, 1, 2, 'fade'])
      expect(r.first, JSON.stringify(r)).toBe(true)
      expect(r.second, JSON.stringify(r)).toBe(true)
      expect(r.paged, JSON.stringify(r)).toBe(true)
      expect(r.reverse, JSON.stringify(r)).toBe(true)
      expect(r.edited, JSON.stringify(r)).toBe(true)
      expect(r.editPosition, JSON.stringify(r)).toBe(true)
      expect(r.animation).toBe('abele-slide-fade')
      expect(r.duration).toBe('0.25s')
      expect(r.reduced).toBe('none')
      expect(r.movable, JSON.stringify(r)).toBe(true)
      expect(r.windowedKey, JSON.stringify(r)).toBe(true)
      expect(r.fullscreen, JSON.stringify(r)).toBe(true)
      expect(r.audienceHidden, JSON.stringify(r)).toBe(true)
      expect(r.closed).toBe(true)
      expect(r.presenterClosed).toBe(true)
      expect(r.escape).toEqual([true, true])
    }
  )

  it('fits a local presenter on a phone with visible notes, previews and timer', async () => {
    if (!onPhone()) {
      emulated = true
      await reloadApp('app.emulateMobile(true)')
      evalRaw(
        "require('@electron/remote').getCurrentWindow().setMinimumSize(0,0);require('@electron/remote').getCurrentWindow().setContentSize(390,844)"
      )
    }
    const r = resultJson(
      await evalLong(`(async()=>{
      const file=app.vault.getAbstractFileByPath(${JSON.stringify(PATH)})
      const opened=(${createFixtureTab})(app.workspace);await opened.openFile(file)
      ${PRELUDE}
      await view.viewer.go(0)
      const tap=async(el)=>{
        const b=el.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2
        const hit=document.elementFromPoint(x,y)?.outerHTML
        if(window.__e2eHost)await window.__e2eHost.tap(x,y)
        else {const cdp=require('@electron/remote').getCurrentWebContents().debugger;
          await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:0}]});
          await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
        return {box:b.toJSON(),hit,target:el.outerHTML}
      }
      await wait(350)
      await picture('phone-deck-entry')
      const present=view.viewer.toolbar.querySelector('button[aria-label^="Present"]')
      await tap(present)
      if(!await until(()=>view.presenter)) {
        const b=present.getBoundingClientRect()
        throw Error('presenter did not open from touch: '+JSON.stringify({box:{x:b.x,y:b.y,width:b.width,height:b.height},target:document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)?.outerHTML,notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent)}))
      }
      try {
        const p=view.presenter
        await p.ready
        const box=p.root.getBoundingClientRect()
        const fits=el=>{const b=el.getBoundingClientRect();return b.width>0 && b.height>0 && b.left>=box.left-1 && b.right<=box.right+1 && b.top>=box.top-1 && b.bottom<=box.bottom+1}
        const r={fill:box.height/window.innerHeight,notes:p.notes.textContent.includes('Private cue'),notesFit:fits(p.notes),currentFit:fits(p.current.viewport),nextFit:fits(p.next.viewport),controlsFit:[...p.root.querySelectorAll('button,select')].filter(el=>getComputedStyle(el).display!=='none' && el.getBoundingClientRect().width>0).every(fits),popouts:app.workspace.getLeavesOfType('abele-deck').filter(l=>l.view.show===view.show).length}
        await wait(350)
        r.shot=await picture('phone-presenter')
        await wait(1100);r.timer=p.root.querySelector('.abele-presenter-timer').textContent!=='00:00'
        const next=[...p.root.querySelectorAll('button')].find(b=>b.textContent==='Next')
        await tap(next);await tap(next);await tap(next);await p.ready
        r.paged=p.current.index===1 && p.notes.textContent.includes('Second cue')
        if(!r.paged)r.pagedState={index:p.current.index,notes:p.notes.textContent.slice(0,80),nextButton:!!next,hit:next&&document.elementFromPoint(next.getBoundingClientRect().left+next.getBoundingClientRect().width/2,next.getBoundingClientRect().top+next.getBoundingClientRect().height/2)?.outerHTML.slice(0,160),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent.slice(0,60))}
        if(window.__e2eHost) {
          try {
            await window.__e2eHost.orientation('landscape')
            if(!await until(()=>window.innerWidth>window.innerHeight))throw Error('phone did not turn')
            await wait(350)
            const b=p.root.getBoundingClientRect()
            r.landscape=[p.notes,p.current.viewport,p.next.viewport].every(el=>{const x=el.getBoundingClientRect();return x.width>0 && x.height>0 && x.left>=b.left-1 && x.right<=b.right+1 && x.top>=b.top-1 && x.bottom<=b.bottom+1})
            r.landscapeShot=await picture('phone-presenter-landscape')
          } finally {await ${RESTORE_PHONE_SCRIPT}}
        }
        r.endTap=await tap([...p.root.querySelectorAll('button')].find(b=>b.textContent==='End show'))
        // CDP acknowledges touchEnd before the resulting click tears the presenter down.
        r.restored=await until(()=>!view.presenter && !view.viewer.root.hidden && !document.querySelector('.abele-presenter'))
        r.afterEnd={presenter:!!view.presenter,viewerHidden:view.viewer.root.hidden,presenters:document.querySelectorAll('.abele-presenter').length}
        await view.viewer.present(false)
        const vp=view.viewer.viewport.getBoundingClientRect(),x=vp.left+vp.width/2,y=vp.bottom-30
        if(window.__e2eHost)await window.__e2eHost.longPress(x,y)
        else {const cdp=require('@electron/remote').getCurrentWebContents().debugger;
          await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:0}]});await wait(800);
          await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
        r.longPress=await until(()=>view.presenter)
        if(view.presenter) {r.longPressShot=await picture('phone-presenter-longpress');view.show.end()}
        return JSON.stringify(r)
      } finally {view.show?.end()}
    })()`)
    )
    expect(r.fill).toBeCloseTo(1, 2)
    expect(r.notes).toBe(true)
    expect(r.notesFit, JSON.stringify(r)).toBe(true)
    expect(r.currentFit, JSON.stringify(r)).toBe(true)
    expect(r.nextFit, JSON.stringify(r)).toBe(true)
    expect(r.controlsFit, JSON.stringify(r)).toBe(true)
    expect(r.popouts).toBe(1)
    expect(r.timer).toBe(true)
    expect(r.paged, JSON.stringify(r)).toBe(true)
    expect(r.restored, JSON.stringify(r)).toBe(true)
    expect(r.longPress, JSON.stringify(r)).toBe(true)
    if (onPhone()) expect(r.landscape, JSON.stringify(r)).toBe(true)
  })
})
