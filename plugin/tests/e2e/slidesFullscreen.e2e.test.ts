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
  phoneEntry,
} from './helpers/obsidianCli'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { RESTORE_PHONE_SCRIPT } from './helpers/phoneState'

/** An attempt cut short leaves its fixture behind; the next one must not meet it. */
const RUN_ID = randomUUID().slice(0, 8)

targets('desktop', 'phone')
const available = isObsidianRunning() && hasTestApi()
const PATH = `sample-fullscreen-deck-${RUN_ID}.md`
const SHOTS = shotDir('abele-fullscreen')
const resultJson = (raw: string) => {
  if (raw.startsWith('Error:')) throw new Error(raw)
  return JSON.parse(raw)
}
let layout: unknown
let windowState: { bounds: unknown; minimum: number[] } | undefined
let emulated = false

beforeAll(async () => {
  if (!available) return
  layout = evalJson('app.workspace.getLayout()')
  if (!onPhone())
    windowState = evalJson(
      "(()=>{const w=require('@electron/remote').getCurrentWindow();return {bounds:w.getBounds(),minimum:w.getMinimumSize()}})()"
    )
  expect(
    await evalLong(`(async()=>{
    if(app.vault.getAbstractFileByPath(${JSON.stringify(PATH)}))throw Error('sample fixture already exists')
    const f=await app.vault.create(${JSON.stringify(PATH)},'---\\ntype: presentation\\n---\\n::slide{layout=title}::\\n# Sample show\\n---\\n# Second\\n---\\n# Third')
    const l=(${createFixtureTab})(app.workspace);await l.openFile(f);return l.view.getViewType()
  })()`)
  ).toBe('abele-deck')
})
afterAll(async () => {
  if (!available) return
  await evalLong(`(async()=>{
    for(const l of app.workspace.getLeavesOfType('abele-deck'))if(l.view.file?.path===${JSON.stringify(PATH)})l.detach()
    const f=app.vault.getAbstractFileByPath(${JSON.stringify(PATH)});if(f)await app.vault.delete(f)
    await app.workspace.requestSaveLayout.run()
    return true
  })()`)
  // Close mobile fixtures first; restore the captured desktop layout only in desktop mode.
  if (emulated) await reloadApp('app.emulateMobile(false)')
  await evalLong(`(async()=>{
    if (${emulated} && app.isMobile) throw Error('Cannot restore desktop layout while mobile')
    await app.workspace.changeLayout(${JSON.stringify(layout)})
    ${windowState ? `const w=require('@electron/remote').getCurrentWindow();w.setMinimumSize(...${JSON.stringify(windowState.minimum)});w.setBounds(${JSON.stringify(windowState.bounds)})` : ''}
    await app.workspace.requestSaveLayout.run()
    return true
  })()`)
})

const PRELUDE = `
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const until=async(fn)=>{const end=Date.now()+5000;while(Date.now()<end){if(fn())return true;await wait(50)}return false}
  // The phone's status bar changes in another process, which answers when it is done.
  const statusIs=async visible=>{if(!status)return true;const end=Date.now()+5000;for(;;){if((await status.getInfo()).visible===visible)return true;if(Date.now()>end)return false;await wait(50)}}
  let leaf=app.workspace.getLeavesOfType('abele-deck').find(l=>l.view.file?.path===${JSON.stringify(PATH)})
  if(!leaf){leaf=(${createFixtureTab})(app.workspace);await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(PATH)}))}
  const v=leaf.view.viewer;await v.ready
  const phone=!!window.__e2eHost,mobile=phone || document.body.classList.contains('is-mobile')
  const native=phone?null:require('@electron/remote').getCurrentWindow()
  const cdp=phone?null:require('@electron/remote').getCurrentWebContents().debugger
  const full=()=>native && (native.isFullScreen() || native.isSimpleFullScreen())
  const status=phone?window.Capacitor?.Plugins?.StatusBar:null
  const hidden=()=>getComputedStyle(v.toolbar).visibility==='hidden' && v.toolbar.inert
  const visible=()=>getComputedStyle(v.toolbar).visibility==='visible' && !v.toolbar.inert
  const tap=async(x,y)=>{
    if(phone)await window.__e2eHost.tap(x,y)
    else if(mobile){await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:0}]});await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
    else {await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})}
  }
  const move=async(x,y)=>{await nativeInputCommand(cdp, 'Input.dispatchMouseEvent',{type:'mouseMoved',x,y})}
  const press=async(key,code,n)=>{
    native.focus()
    if(!await until(()=>document.hasFocus()))throw Error('keyboard target window did not gain focus')
    await nativeInputCommand(cdp, 'Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n})
    await nativeInputCommand(cdp, 'Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:n,nativeVirtualKeyCode:n})
  }
  const picture=async(name)=>{
    await Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),wait(3000).then(()=>{throw Error('window not drawing')})])
    const path=${JSON.stringify(SHOTS)}+'/'+name+'.png'
    if(phone)return await window.__e2eHost.shot(path)
    const fs=require('fs');fs.mkdirSync(${JSON.stringify(SHOTS)},{recursive:true});fs.writeFileSync(path,(await native.capturePage()).toPNG());return path
  }
  const active=()=>v.viewport.querySelector('.abele-slide:not([hidden])')
  const slideBox=()=>{const b=active().getBoundingClientRect();return [b.x,b.y,b.width,b.height]}
`
const probe = async (name: string) =>
  resultJson(
    await evalLong(`(async()=>{${PRELUDE}
  const beforeStatus=status?(await status.getInfo()).visible:null
  const beforeFull=full()
  await v.go(0)
  await app.workspace.revealLeaf(leaf)
  app.workspace.setActiveLeaf(leaf,{focus:true})
  const play=v.toolbar.querySelector('button[aria-label="Play"]')
  let previous='',stable=0,point,clicked=false
  const clickedPlay=()=>{clicked=true}
  play.addEventListener('click',clickedPlay,{once:true})
  try {
    if(!await until(()=>{
      const b=play.getBoundingClientRect(),x=Math.round(b.left+b.width/2),y=Math.round(b.top+b.height/2)
      const hit=play.ownerDocument.elementFromPoint(x,y),signature=JSON.stringify([b.x,b.y,b.width,b.height])
      const hittable=!play.disabled&&b.width>0&&b.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight&&play.contains(hit)
      stable=hittable&&signature===previous?stable+1:0;previous=signature;point={x,y,hit:hit?.outerHTML}
      return stable>=5
    }))throw Error('Play has no stable native target: '+JSON.stringify(point))
    await tap(point.x,point.y)
    if(!await until(()=>clicked))throw Error('Play tap did not reach its button: '+JSON.stringify({point,active:app.workspace.getActiveFile()?.path}))
    if(!await until(()=>v.root.classList.contains('abele-deck-presenting')))throw Error('Play did not start')
    if(!mobile && !await until(full))throw Error('Play did not enter native fullscreen')
    await wait(300)
    const r={fullscreen:mobile || full(),initiallyHidden:hidden(),fill:v.root.getBoundingClientRect().height/innerHeight}
    r.idleShot=await picture(${JSON.stringify(name)}+'-idle')
    const size=slideBox()
    if(mobile){await tap(innerWidth/2,innerHeight/2);r.centerNoNavigation=v.index===0}
    else {
      await move(innerWidth/2,innerHeight/2);await wait(200);r.contentDoesNotReveal=hidden()
      await move(innerWidth/2,10)
    }
    r.revealed=await until(visible)
    await wait(200)
    r.sizeUnchanged=JSON.stringify(size)===JSON.stringify(slideBox())
    r.controlsShot=await picture(${JSON.stringify(name)}+'-controls')
    if(!mobile)await move(innerWidth/2,innerHeight/2)
    // Observe the idle transition: input delivery and timers can lag under shared load.
    // A toolbar which never hides still fails the bounded condition wait.
    r.hiddenAfterIdle=await until(hidden)
    if(status)r.statusHidden=(await status.getInfo()).visible===false
    if(mobile) {
      await tap(innerWidth-25,innerHeight/2);r.tapNext=await until(()=>v.index===1)
      const x1=innerWidth*.8,x2=innerWidth*.2,y=innerHeight/2
      if(phone)await window.__e2eHost.swipe(x1,y,x2,y)
      else {await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x1,y,id:0}]});
        for(let i=1;i<=5;i++){await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x1+(x2-x1)*i/5,y,id:0}]});await wait(30)}
        await nativeInputCommand(cdp, 'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})}
      r.swipe=await until(()=>v.index===2)
      if(phone){
        await window.__e2eHost.orientation('landscape');if(!await until(()=>innerWidth>innerHeight))throw Error('phone did not turn')
        await wait(2800);r.landscapeShot=await picture(${JSON.stringify(name)}+'-landscape')
        const s=active().getBoundingClientRect();r.landscapeFits=s.left>=-1 && s.right<=innerWidth+1 && s.bottom<=innerHeight+1
      }
    } else {
      // A person clicks the content after Play, rather than leaving focus as present() set it.
      await tap(innerWidth/2,innerHeight/2)
      r.keyboard=true
      for(const [key,code,n,index] of [
        ['ArrowRight','ArrowRight',39,1],[' ','Space',32,2],
        ['PageUp','PageUp',33,1],['PageDown','PageDown',34,2],
        ['ArrowLeft','ArrowLeft',37,1]
      ]){
        await press(key,code,n)
        if(!await until(()=>v.index===index))throw Error('Fullscreen key failed: '+key+' at '+v.index)
      }
    }
    if(phone)v.root.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    else await press('Escape','Escape',27)
    r.restored=await until(()=>v.root.parentElement===leaf.view.contentEl && (mobile || full()===beforeFull))
    if(status)r.statusRestored=await statusIs(beforeStatus)
    return JSON.stringify(r)
  } finally {
    play.removeEventListener('click',clickedPlay)
    console.info('Play delivery',JSON.stringify({clicked,point,presenting:v.root.classList.contains('abele-deck-presenting')}))
    v.exitPresenting();if(phone)await ${RESTORE_PHONE_SCRIPT}
  }
})()`)
  )
const verify = (r: Record<string, unknown>, mobile: boolean) => {
  for (const k of [
    'fullscreen',
    'initiallyHidden',
    'revealed',
    'sizeUnchanged',
    'hiddenAfterIdle',
    'restored',
  ])
    expect(r[k], JSON.stringify(r)).toBe(true)
  expect(r.fill).toBeCloseTo(1, 2)
  for (const k of mobile
    ? ['centerNoNavigation', 'tapNext', 'swipe']
    : ['contentDoesNotReveal', 'keyboard'])
    expect(r[k], JSON.stringify(r)).toBe(true)
  if (onPhone())
    for (const k of ['statusHidden', 'statusRestored', 'landscapeFits'])
      expect(r[k], JSON.stringify(r)).toBe(true)
}

describe.skipIf(!available)('fullscreen show without permanent chrome', () => {
  it.skipIf(onPhone())(
    'owns real keys outside the leaf scope for every desktop fullscreen entry',
    async () => {
      const result = resultJson(
        await evalLong(`(async()=>{${PRELUDE}
      await app.workspace.revealLeaf(leaf)
      app.workspace.setActiveLeaf(leaf,{focus:true})
      const beforeFull=native.isFullScreen(),beforeSimple=native.isSimpleFullScreen()
      const blocker=new app.scope.constructor(app.scope)
      let swallowed=0,pushed=false
      blocker.register(null,null,event=>{swallowed++;return false})
      const clickSlide=async()=>{
        const b=active().getBoundingClientRect()
        await tap(b.left+b.width/2,b.top+b.height/2)
      }
      const keys=async()=>{
        for(const [key,code,n,index] of [
          ['ArrowRight','ArrowRight',39,1],[' ','Space',32,2],
          ['PageUp','PageUp',33,1],['PageDown','PageDown',34,2],
          ['ArrowLeft','ArrowLeft',37,1],['ArrowDown','ArrowDown',40,2],
          ['ArrowUp','ArrowUp',38,1]
        ]){
          await press(key,code,n)
          if(!await until(()=>v.index===index))throw Error('Real key failed: '+JSON.stringify({key,index:v.index,focus:document.activeElement?.outerHTML.slice(0,250),swallowed}))
        }
      }
      try {
        native.setSimpleFullScreen(false);native.setFullScreen(false)
        if(!await until(()=>!full()))throw Error('window did not leave fullscreen')
        // Prove this scope really consumes keys before the viewer's window listener.
        app.keymap.pushScope(blocker);pushed=true
        await v.go(0);v.root.focus();await press('ArrowRight','ArrowRight',39)
        if(v.index!==0 || swallowed===0)throw Error('host hotkey precondition failed')
        const modes=[]
        for(const mode of ['in-tab','native','already-native']){
          if(mode==='already-native'){
            // Follow the fullscreen adapter's platform policy: this host uses simple
            // fullscreen on macOS, where native Spaces entry can remain pending.
            if(require('process').platform==='darwin')native.setSimpleFullScreen(true)
            else native.setFullScreen(true)
            if(!await until(full))throw Error('window did not enter fullscreen')
          }
          await v.go(0)
          await v.present(mode!=='in-tab')
          if(mode!=='in-tab' && !await until(full))throw Error('Play did not enter fullscreen')
          await clickSlide()
          await keys()
          // Reparenting or hiding focused controls can leave the body as the key target.
          document.activeElement.blur()
          await press('ArrowLeft','ArrowLeft',37)
          if(!await until(()=>v.index===0))throw Error('body focus did not navigate')
          const field=document.createElement('textarea')
          document.body.append(field)
          try {
            field.focus()
            await press('ArrowRight','ArrowRight',39)
            if(!await until(()=>v.index===1))throw Error('focus left in the workspace did not navigate')
          } finally {field.remove()}
          await press('Escape','Escape',27)
          if(!await until(()=>!v.root.classList.contains('abele-deck-presenting')))throw Error('Escape did not end '+mode)
          if(!await until(()=>!!full()===(mode==='already-native')))throw Error('fullscreen not restored after '+mode)
          modes.push(mode)
        }
        app.keymap.popScope(blocker);pushed=false
        // Native fullscreen entered through the window controls, without Play.
        await v.go(0);await clickSlide();await keys()
        await press('Escape','Escape',27)
        if(!await until(()=>!full()))throw Error('Escape did not leave native window fullscreen')
        return JSON.stringify({modes,swallowed})
      } finally {
        v.exitPresenting()
        if(pushed)app.keymap.popScope(blocker)
        native.setSimpleFullScreen(beforeSimple);native.setFullScreen(beforeFull)
      }
    })()`)
      )
      expect(result.modes).toEqual(['in-tab', 'native', 'already-native'])
      expect(result.swallowed).toBeGreaterThan(0)
    }
  )

  it('enters from the actual Play gesture and reveals controls only at the top or on touch', async () => {
    verify(await probe(onPhone() ? 'phone' : 'desktop'), onPhone())
  })
  it.skipIf(onPhone())('fits and navigates under phone emulation', async () => {
    emulated = true
    evalRaw("require('@electron/remote').getCurrentWindow().setMinimumSize(0,0)")
    await reloadApp(phoneEntry(390, 844))
    verify(await probe('emulated-phone'), true)
  })
  it.skipIf(onPhone())(
    'accepts hardware keyboard input in the mobile presentation layout',
    async () => {
      const result = resultJson(
        await evalLong(`(async()=>{${PRELUDE}
      if(!mobile)throw Error('mobile layout required')
      await v.go(0)
      await v.present(false)
      try {
        await tap(innerWidth/2,innerHeight/2)
        const indices=[]
        for(const [key,code,n,index] of [
          ['ArrowRight','ArrowRight',39,1],[' ','Space',32,2],
          ['PageUp','PageUp',33,1],['PageDown','PageDown',34,2],
          ['ArrowLeft','ArrowLeft',37,1]
        ]){
          await press(key,code,n)
          if(!await until(()=>v.index===index))throw Error('Mobile hardware key failed: '+key+' at '+v.index)
          indices.push(v.index)
        }
        await press('Escape','Escape',27)
        return JSON.stringify({indices,ended:await until(()=>!v.root.classList.contains('abele-deck-presenting'))})
      } finally {v.exitPresenting()}
    })()`)
      )
      expect(result.indices).toEqual([1, 2, 1, 2, 1])
      expect(result.ended).toBe(true)
    }
  )
  it('ends a mobile show when another tab or file becomes active', async () => {
    if (!onPhone() && !emulated) {
      emulated = true
      await reloadApp('app.emulateMobile(true)')
    }
    const result = resultJson(
      await evalLong(`(async()=>{${PRELUDE}
      if(!mobile)throw Error('mobile layout required')
      const path='sample-navigation-note-${RUN_ID}.md'
      if(app.vault.getAbstractFileByPath(path))throw Error('sample fixture already exists')
      const file=await app.vault.create(path,'# Sample destination')
      const before=status?(await status.getInfo()).visible:null
      let other
      try {
        app.workspace.setActiveLeaf(leaf,{focus:true})
        await v.present(false);await wait(200)
        const hiddenOnTab=await statusIs(false)
        other=(${createFixtureTab})(app.workspace);await other.openFile(file)
        const tabEnded=await until(()=>v.root.parentElement===leaf.view.contentEl && !v.root.classList.contains('abele-deck-presenting'))
        await wait(200)
        const tabRestored=await statusIs(before)
        other.detach();other=null
        app.workspace.setActiveLeaf(leaf,{focus:true})
        await v.present(false);await wait(200)
        const hiddenOnFile=await statusIs(false)
        await leaf.openFile(file)
        const fileEnded=await until(()=>!v.root.isConnected && !v.root.classList.contains('abele-deck-presenting'))
        await wait(200)
        const fileRestored=await statusIs(before)
        return JSON.stringify({hiddenOnTab,tabEnded,tabRestored,hiddenOnFile,fileEnded,fileRestored,type:leaf.view.getViewType()})
      } finally {
        v.exitPresenting();other?.detach()
        await leaf.openFile(app.vault.getAbstractFileByPath(${JSON.stringify(PATH)}))
        await app.vault.delete(file)
      }
    })()`)
    )
    for (const key of [
      'hiddenOnTab',
      'tabEnded',
      'tabRestored',
      'hiddenOnFile',
      'fileEnded',
      'fileRestored',
    ])
      expect(result[key], JSON.stringify(result)).toBe(true)
    expect(result.type).toBe('markdown')
  })
})
