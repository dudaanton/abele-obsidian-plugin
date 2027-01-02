import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect } from 'vitest'
import { columnShot } from './columnShots'
import { modalDismiss } from './modalDismiss'
import { evalLong, reloadApp, reloadPlugin } from './obsidianCli'
import { shotDir } from './shots'
import { exposeToPhone } from './phone'
import { rebindFixtureListener } from './fixtureRebind'

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(label: string, test: () => boolean, ms = 30000) {
  const end = Date.now() + ms
  while (!test() && Date.now() < end) await delay(200)
  expect(test(), 'Timed out waiting for ' + label).toBe(true)
}

export async function exerciseListeners(phone: boolean, emulated = false) {
  const layout = phone ? 'phone' : 'desktop'
  const shots = shotDir('abele-listeners')
  const shot = (name: string) => columnShot(`${shots}/${layout}-${name}.png`)
  const polls = { a: 0, b: 0 }
  const ack = { a: [] as string[], b: [] as string[] }
  let status = 200,
    failures = 0,
    full = false,
    available = 0
  const server = createServer((req, res) => {
    const key =
      req.headers.authorization === 'Bearer sample-token-a'
        ? 'a'
        : req.headers.authorization === 'Bearer sample-token-b'
          ? 'b'
          : undefined
    if (!key) {
      res.writeHead(401).end()
      return
    }
    const [op, cursor] = (req.url ?? '').slice(1).split('/')
    res.setHeader('Content-Type', 'application/json')
    if (op === 'ack') {
      ack[key].push(cursor)
      res.end('{}')
      return
    }
    polls[key]++
    if (key === 'a' && status !== 200) {
      res.writeHead(status).end('{}')
      return
    }
    if (key === 'b' && failures > 0) {
      failures--
      res.writeHead(503).end('{}')
      return
    }
    const sequence = Number(cursor)
    const flood = key === 'a' && full
    const count = flood ? 1400 : sequence < available ? 1 : 0
    const items = Array.from({ length: count }, (_, i) => ({
      id: sequence + '-' + i,
      data: flood ? key : 'Incoming sample ' + key,
    }))
    res.end(JSON.stringify({ cursor: String(sequence + (count ? 1 : 0)), items, more: flood }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let port = (server.address() as AddressInfo).port
  let unexpose: (() => Promise<void>) | undefined
  const row = async (label: string, name?: string) => {
    expect(await evalLong(`window.__sampleInbox.row(${JSON.stringify(label)})`, 45000)).toBe('true')
    if (name) shot(name)
  }
  const captureRows = async (phase: string, label: string, reopenDialog = true) => {
    const run = (action: string) =>
      evalLong(`window.__sampleInbox.surface(${JSON.stringify(action)},${JSON.stringify(label)})`)
    expect(await run('tree')).toBe('true')
    shot(phase + '-tree')
    expect(await run('list')).toBe('true')
    shot(phase + '-list')
    if (reopenDialog) {
      expect(await run('dialog')).toBe('true')
    } else {
      expect(await run('closed-dialog')).toBe('true')
      shot(phase + '-dialog')
      expect(await run('dismiss')).toBe('true')
    }
  }
  let scenarioFailed = false
  try {
    if (phone && !emulated) {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(
        port,
        20000,
        true,
        async () => (port = await rebindFixtureListener(server, excluded))
      )
    }
    const origin = 'http://127.0.0.1:' + port
    const script = `// @name Sample inbox
const {op,params:options,cursor}=listener
const headers={Authorization:'Bearer \${abele_key:'+options.key+'}'}
const reply=await listener.fetch('${origin}/'+op+'/'+(cursor??'0'),{headers})
return op==='ack'?true:reply.data`
    expect(
      await evalLong(
        `(async()=>{
    const api=window.__abeleTest,chats=api.ChatService.getInstance(),config=api.AbeleConfig.getInstance()
    const store=api.secrets(),service=api.ScriptService.getInstance()
    const folder=config.ai.scriptsFolder||'SampleScripts', path=folder+'/sample-inbox.js'
    const keys=${phone ? "['a']" : "['b','a']"}
    const origin=${JSON.stringify(origin)}, slot='abele-key-destinations-v1'
    const previous=app.loadLocalStorage(slot), destinations={...previous}
    if(app.vault.getAbstractFileByPath(path)||keys.some(k=>store.get('sample-inbox-'+k))) throw Error('Fixture occupied')
    const backup={previous,folder,path,keys,paths:[],madeFolder:!app.vault.getAbstractFileByPath(folder),
      enabled:config.ai.enabled,scriptsEnabled:config.ai.scriptsEnabled,scriptsFolder:config.ai.scriptsFolder}
    const save=()=>app.saveLocalStorage('sample-inbox-test',backup)
    save()
    config.ai.enabled=true;config.ai.scriptsEnabled=true;config.ai.scriptsFolder=folder
    for(const k of keys){
      const name='sample-inbox-'+k
      store.set(name,'sample-token-'+k)
      config.ai.secrets.push({name,keyId:name,id:crypto.randomUUID(),allowedOrigins:[origin]})
      destinations[name]=[origin]
    }
    app.saveLocalStorage(slot,destinations)
    await store.flush();await config.saveSettings()
    if(backup.madeFolder)await app.vault.createFolder(folder)
    await app.vault.create(path,${JSON.stringify(script)})
    const wait=ms=>new Promise(r=>setTimeout(r,ms))
    const until=async (label,fn)=>{
      for(let i=0;i<300;i++){
        const found=await fn()
        if(found){await wait(400);return found}
        await wait(100)
      }
      throw Error('Timed out waiting for '+label)
    }
    await until('listener script indexing',async()=>{await service.refreshForReview();return service.get(path)?.hash})
    await service.confirm(service.get(path))
    const sessions={},turns={a:0,b:0}
    const fixture=window.__sampleInbox={sessions,turns}
    const blocked=new Promise(resolve=>fixture.release=resolve)
    const realFetch=window.fetch, fake='https://sample-inbox.invalid/', plans={}
    fixture.restore=()=>{window.fetch=realFetch}
    window.fetch=async(url,init)=>{
      if(typeof url!=='string'||!url.startsWith(fake))return realFetch(url,init)
      const k=url.slice(fake.length).split('/')[0], plan=plans[k]
      const step=plan.step++
      if(step>=2){
        turns[k]++
        if(k==='a'&&turns.a===1)await blocked
      }
      const chunks=step===0?[
        {choices:[{delta:{tool_calls:[{index:0,id:'sample-'+k,type:'function',function:{name:'manage_background_tasks',arguments:JSON.stringify(plan.args)}}]}}]},
        {choices:[{delta:{},finish_reason:'tool_calls'}]}
      ]:[{choices:[{delta:{content:'Sample complete'},finish_reason:'stop'}]}]
      return new Response(chunks.map(c=>'data: '+JSON.stringify(c)+'\\n\\n').join('')+'data: [DONE]\\n\\n',{headers:{'Content-Type':'text/event-stream'}})
    }
    for(const k of keys){
      const session=sessions[k]=chats.getSession(chats.createTab())
      session.resolveModel=()=>({id:'fake',name:'Fake',baseUrl:fake+k+'/v1',apiKey:'none',contextWindow:100000,maxTokens:1000,supportsReasoning:false})
      for(const name of ['generateTitle','generateSummary','generateRecap','autoCompactIfNeeded'])session.summarizer[name]=async()=>{}
      session.permissionMode.value='confirm-all'
      session.inheritToolSections(['web','delegation','scripts'])
      const modes={...session.toolModes.value,manage_background_tasks:'ask','script_sample-inbox':'auto',fetch:'auto'}
      // The first chat never switched the script either way: Allow on the card is enough.
      if(k===keys[0]){delete modes['script_sample-inbox'];modes.create_script='off'}
      session.toolModes.value=modes
      await session.addUserNote('Sample inbox '+k)
      await session.saveForRelease()
      backup.paths.push(session.currentChatFile.value.path);save()
      const args={action:'start_listener',script:'script_sample-inbox',params:{key:'sample-inbox-'+k}}
      plans[k]={step:0,args}
      await chats.revealSidebar({focus:false})
      const panel=await until('visible chat sidebar '+k,()=>app.workspace.getLeavesOfType('abele-ai-sidebar-view')
        .map(leaf=>leaf.view.containerEl).find(el=>el.isConnected&&el.offsetWidth))
      const doc=panel.ownerDocument, workspaceDoc=app.workspace.containerEl.ownerDocument
      await session.sendMessage('Start sample inbox '+k)
      const allow=()=>[...panel.querySelectorAll('.abele-tool-approval button')].find(b=>b.textContent.trim()==='Allow'&&!b.disabled)
      await until('pending listener tool call '+k,()=>session.pendingToolCalls.value[0]?.name==='manage_background_tasks')
      await until('listener Allow button '+k,allow)
      const preview=panel.querySelector('.abele-tool-approval .internal-link')
      if(preview?.getAttribute('href')!==path)throw Error('Listener preview must open the selected script')
      const approve=async()=>{
        const button=allow()
        button.click()
        await until('completed listener approval turn '+k,()=>plans[k].step===2&&!session.pendingToolCalls.value.length&&!session.isBusy&&session.messages.value.some(m=>m.role==='assistant'&&m.content.includes('Sample complete')))
        if(session.error.value)throw Error(session.error.value)
      }
      if(k==='b'){await approve();continue}
      fixture.card=()=>panel.querySelector('.abele-tool-approval')
      fixture.startDialog=async()=>{
        const icon=()=>panel.querySelector('.abele-file-trigger-indicator .clickable-icon')
        await until('background activity indicator',icon)
        icon().click()
        return true
      }
      fixture.start=async()=>{await approve();return fixture.startDialog()}
      const state=fixture.state=()=>[doc,window.activeDocument,workspaceDoc]
        .map(d=>d?.querySelector('.abele-file-trigger-modal .abele-listener-state')).find(Boolean)
      fixture.expand=async()=>{
        const dismiss=${modalDismiss.toString()}
        dismiss(state().closest('.modal-container')).click()
        await until('background activity dialog to close',()=>!state())
        const divider=()=>[...panel.querySelectorAll('.abele-session-mark__label')].filter(el=>el.textContent.includes('External data')).at(-1)
        await until('collapsed incoming divider',()=>divider()?.getAttribute('aria-expanded')==='false')
        divider().click()
        await until('expanded incoming items',()=>panel.querySelector('.abele-session-mark__items')?.textContent.includes('Incoming sample a'))
        divider().scrollIntoView({block:'center'})
        await wait(400)
        return true
      }
      fixture.badge=label=>until('background badge '+label,()=>[...panel.querySelectorAll('.abele-file-trigger-indicator button')]
        .some(button=>button.getAttribute('aria-label')===label&&button.textContent.trim()==='1'))
      fixture.surface=async(action,label)=>{
        const dismiss=${modalDismiss.toString()}
        const surfaces=window.__e2eHost?.surfaces??workspaceDoc
        const hasBadge=root=>[...root.querySelectorAll('.abele-file-trigger-indicator button')]
          .some(button=>button.getAttribute('aria-label')===label&&button.textContent.trim()==='1')
        const closeModal=async(root)=>{
          const container=root?.closest('.modal-container')
          if(container){dismiss(container)?.click();await until('modal dismissed',()=>!container.isConnected)}
        }
        const root=app.workspace.getLeavesOfType('abele-ai-sidebar-view')
          .map(leaf=>leaf.view.containerEl).find(el=>el.isConnected&&el.offsetWidth)??panel
        const toggle=root.querySelector('.abele-chat-switch__current')
        if(action==='tree'){
          await closeModal(state())
          if(!surfaces.querySelector('.abele-chat-tree'))toggle.click()
          const tree=await until('chat tree',()=>surfaces.querySelector('.abele-chat-tree'))
          const path=backup.paths.at(-1)
          const findRow=()=>[...tree.querySelectorAll('[data-chat]')].find(row=>row.dataset.chat===path||chats.getSession(row.dataset.chat)?.currentChatFile.value?.path===path)
          const closed=tree.querySelector('.abele-chat-tree__closed > .tree-item-self')
          if(!findRow()&&closed?.getAttribute('aria-expanded')!=='true')closed?.click()
          const row=await until('chat tree badge',()=>{const row=findRow();return row&&hasBadge(row)&&row})
          row.scrollIntoView({block:'nearest'})
        }else if(action==='list'){
          const tree=surfaces.querySelector('.abele-chat-tree')
          if(tree?.closest('.modal-container'))await closeModal(tree)
          else if(tree)toggle.click()
          app.commands.executeCommandById('abele:agents')
          const list=await until('agents list',()=>surfaces.querySelector('.abele-agents'))
          const card=await until('agents list badge',()=>[...list.querySelectorAll('.abele-card')]
            .find(row=>row.textContent.includes(backup.paths.at(-1))&&hasBadge(row)))
          card.scrollIntoView({block:'nearest'})
        }else if(action==='closed-dialog'){
          const card=[...surfaces.querySelectorAll('.abele-agents .abele-card')]
            .find(row=>row.textContent.includes(backup.paths.at(-1))&&hasBadge(row))
          const button=[...card.querySelectorAll('.abele-file-trigger-indicator button')]
            .find(button=>button.getAttribute('aria-label')===label)
          button.click()
          await until('closed listener dialog',()=>state()?.textContent.includes('Paused'))
        }else{
          await closeModal(state())
          await closeModal(surfaces.querySelector('.abele-agents'))
          if(action==='dialog')await fixture.startDialog()
        }
        return true
      }
      fixture.started=()=>until('first long turn in chat a',()=>turns.a===1)
      fixture.row=label=>until('listener row '+label,()=>state()?.textContent.includes(label))
      fixture.click=label=>state().closest('.setting-item').querySelector('[aria-label="'+label+'"]').click()
      const visibility=new Map()
      fixture.hide=hidden=>{
        // App suspension affects both the chat drawer and the vault-wide poller.
        for(const target of new Set([doc,workspaceDoc])){
          if(hidden){
            visibility.set(target,Object.getOwnPropertyDescriptor(target,'hidden'))
            Object.defineProperty(target,'hidden',{value:true,configurable:true})
          }else{
            if(!visibility.has(target))continue
            const previous=visibility.get(target)
            if(previous)Object.defineProperty(target,'hidden',previous)
            else delete target.hidden
            visibility.delete(target)
          }
          const ViewEvent=target.defaultView?.Event??Event
          target.dispatchEvent(new ViewEvent('visibilitychange'))
        }
      }
    }
    return true
   })()`,
        90000
      )
    ).toBe('true')
    expect(
      await evalLong(`(()=>{
      const card=window.__sampleInbox.card()
      return card.querySelector('.abele-tool-approval__what').textContent.trim()==='Start listener'
        && card.querySelector('.internal-link')?.textContent.includes('sample-inbox.js')
        && !/[a-f0-9]{64}/i.test(card.textContent)
    })()`)
    ).toBe('true')
    shot('approval')
    await evalLong('window.__sampleInbox.start()')
    await row('Listening', 'listening')
    expect(await evalLong("window.__sampleInbox.badge('1 in the background')")).toBe('true')
    if (!phone || emulated) await captureRows('active', '1 in the background')
    expect(
      await evalLong(`window.__sampleInbox.state().parentElement.textContent.includes('0 pending')`)
    ).toBe('false')
    if (emulated) {
      available = 1
      await evalLong('window.__sampleInbox.release()')
      await until('chat a first confirmation', () => ack.a.includes('1'))
      expect(await evalLong('window.__sampleInbox.expand()', 45000)).toBe('true')
      shot('expanded')
      await evalLong('window.__sampleInbox.startDialog()')
      await evalLong("window.__sampleInbox.click('Stop')")
      await row('Paused', 'paused')
      expect(await evalLong("window.__sampleInbox.badge('Stopped or paused: 1')")).toBe('true')
      await captureRows('stopped', 'Stopped or paused: 1')
      await evalLong(
        'window.__abeleTest.ChatService.getInstance().closeTab(window.__sampleInbox.sessions.a.id)'
      )
      await captureRows('closed', 'Stopped or paused: 1', false)
      return
    }
    if (phone) {
      await evalLong('window.__sampleInbox.hide(true)')
      await row('Paused', 'suspended')
      const before = polls.a
      await delay(2200)
      expect(polls.a).toBe(before)
      await evalLong('window.__sampleInbox.hide(false)')
      await until('foreground poll', () => polls.a > before)
      await row('Listening', 'resumed')
    } else {
      available = 1
      await until('chat b first confirmation', () => ack.b.includes('1'))
      expect(await evalLong('window.__sampleInbox.started()')).toBe('true')
      available = 2
      await until('chat b second confirmation', () => ack.b.includes('2'))
      expect(ack.a).toEqual(['0'])
      failures = 9
    }
    status = 503
    await row('Offline', 'offline')
    await evalLong('window.__sampleInbox.release()')
    status = 409
    await row('Waiting for another device', 'conflict')
    status = 403
    await row('Needs attention', 'attention')
    status = 200
    await evalLong("window.__sampleInbox.click('Start')")
    await row('Listening')
    if (!phone) await until('chat a second confirmation', () => ack.a.includes('2'))
    await evalLong('(()=>{window.__sampleInbox.sessions.a.resolveModel=()=>null;return true})()')
    full = true
    await row('Queue full', 'full')
    await evalLong("window.__sampleInbox.click('Stop')")
    await row('Paused', 'paused')
    expect(await evalLong("window.__sampleInbox.badge('Stopped or paused: 1')")).toBe('true')
    if (!phone) await captureRows('stopped', 'Stopped or paused: 1')
    full = false
    const stopped = polls.a
    if (!phone) {
      expect(await evalLong('window.__sampleInbox.expand()', 45000)).toBe('true')
      shot('expanded')
      await until('nine failed polls in chat b', () => failures === 0, 330000)
      const before = polls.b
      await until('chat b poll after failures', () => polls.b > before, 80000)
      expect(polls.a).toBe(stopped)
      await evalLong(
        'window.__abeleTest.ChatService.getInstance().closeTab(window.__sampleInbox.sessions.a.id)'
      )
      await captureRows('closed', 'Stopped or paused: 1', false)
      available = 0
      reloadPlugin()
      const afterPlugin = polls.b
      await until('open chat poll after plugin reload', () => polls.b > afterPlugin)
      expect(polls.a).toBe(stopped)
      await reloadApp()
      const after = polls.b
      await until('chat b poll after restart', () => polls.b > after)
      expect(polls.a).toBe(stopped)
      expect(
        await evalLong(`(()=>{const chats=window.__abeleTest.ChatService.getInstance()
       const [open,closed]=app.loadLocalStorage('sample-inbox-test').paths
       return chats.isBackgroundChatOpen(open)&&!chats.isBackgroundChatOpen(closed)})()`)
      ).toBe('true')
    }
  } catch (error) {
    scenarioFailed = true
    throw error
  } finally {
    await cleanup().catch((error) => {
      if (!scenarioFailed) throw error
      console.error('Listener fixture cleanup also failed', error)
    })
  }

  async function cleanup() {
    try {
      await evalLong(`(async()=>{
      const f=app.loadLocalStorage('sample-inbox-test')
      if(!f)return
      window.__sampleInbox?.hide?.(false)
      window.__sampleInbox?.release?.()
      window.__sampleInbox?.restore?.()
      delete window.__sampleInbox
      const api=window.__abeleTest,config=api.AbeleConfig.getInstance(),chats=api.ChatService.getInstance(),store=api.secrets()
      for(const path of f.paths){
        const session=chats.getSessionByFile(path),file=app.vault.getAbstractFileByPath(path)
        if(session)await chats.deleteChat(session.id)
        else if(file)await app.vault.delete(file)
      }
      const file=app.vault.getAbstractFileByPath(f.path)
      if(file)await app.vault.delete(file)
      const folder=app.vault.getAbstractFileByPath(f.folder)
      for(const k of f.keys)store.remove('sample-inbox-'+k)
      config.ai.secrets=config.ai.secrets.filter(s=>!f.keys.some(k=>s.keyId==='sample-inbox-'+k))
      Object.assign(config.ai,{scriptsFolder:f.scriptsFolder,scriptsEnabled:f.scriptsEnabled,enabled:f.enabled})
      app.saveLocalStorage('abele-key-destinations-v1',f.previous??null)
      await store.flush();await config.saveSettings();await api.ScriptService.getInstance().refreshForReview()
      if(f.madeFolder&&folder?.children?.length===0)await app.vault.delete(folder,true)
      app.saveLocalStorage('sample-inbox-test',null)
    })()`)
    } finally {
      await unexpose?.().catch(() => undefined)
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}
