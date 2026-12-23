import { largeChatFixture } from './helpers/largeChatFixture'
import { expect, it } from 'vitest'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { evalLong } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'

targets('desktop')

it('offers a choice before loading the whole conversation on a phone', async () => {
  const shot = shotDir('abele-phone') + '/chat-whole.png'
  const report = await withEmulatedPhone(() =>
    evalLong(
      `(async()=>{
 const chats=window.__abeleTest.ChatService.getInstance()
 const previous=chats.activeTabId.value
 const path='SamplePages-'+crypto.randomUUID()+'.abchat'
 const line=o=>JSON.stringify(o)+'\\n'
 const file=await app.vault.create(path,line({v:2,k:'meta',type:'abele-chat'})+
 line({k:'future',value:'p'.repeat(1024*1024)}).repeat(17)+line({k:'msg',role:'user',id:'one',timestamp:1,content:'Sample'}))
 let tab
 try{
 tab=chats.createTab()
 const session=chats.getSession(tab)
 await session.load(file)
 const choose=async accept=>{
 const pending=session.ensureCompleteHistory().then(()=>true,error=>{if(error.name==='AbortError')return false;throw error})
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 for(let i=0;i<100&&!document.querySelector('.abele-confirm__message');i++)await delay(50)
 await delay(400)
 const message=document.querySelector('.abele-confirm__message')
 if(!message)throw Error('Missing confirmation')
 const modal=message.closest('.modal')
 if(!accept){
 const image=await require('@electron/remote').getCurrentWebContents().capturePage()
 require('fs').writeFileSync(${JSON.stringify(shot)},image.toPNG())
 }
 const button=[...modal.querySelectorAll('button')].find(b=>b.textContent.trim()===(accept?'Load the whole chat':'Cancel'))
 if(!button||!message.textContent.includes('Obsidian'))throw Error('Missing warning or action')
 button.click()
 return pending
 }
 const cancelled=!(await choose(false))&&session.historyIsPaged
 const loaded=await choose(true)
 return JSON.stringify({cancelled,loaded,whole:!session.historyIsPaged,rows:session.messages.value.length})
 }finally{
 if(tab)await chats.closeTab(tab)
 if(previous)chats.switchTab(previous)
 if(app.vault.getFileByPath(path))await app.fileManager.trashFile(file)
 }
 })()`,
      90000
    )
  )
  expect(JSON.parse(report)).toEqual({ cancelled: true, loaded: true, whole: true, rows: 1 })
}, 150000)

it('shows the image-heavy phone transcript before asking for model history', async () => {
  const raw = await withEmulatedPhone(() =>
    evalLong(
      `(async()=>{
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  const chats=window.__abeleTest.ChatService.getInstance()
  const previous=chats.activeTabId.value
  const root='SampleImageChat-'+crypto.randomUUID()
  let tab
  try{
    await app.vault.createFolder(root)
    ${largeChatFixture}
    tab=chats.createTab()
    const started=performance.now()
    const opened=chats.openChatInTab(tab,file).then(()=>true)
    while(!await Promise.race([opened,wait(50)])){
      if(document.querySelector('.abele-confirm__message'))throw Error('Unexpected warning on open')
    }
    const session=chats.getSessionByFile(path)
    await chats.revealSidebar({focus:false})
    const mounted=()=>[...document.querySelectorAll('.abele-ai-chat__messages [data-message-id]')]
      .some(el=>el.dataset.messageId===tail && el.getClientRects().length)
    for(let i=0;i<200&&!mounted();i++)await wait(50)
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    const firstScreenMs=performance.now()-started
    if(!mounted()||!session.phoneHistoryPaged)throw Error('Missing paged chat tail')
    const count=session.messages.value.length+session.archivedMessageCount.value
    const older=await session.loadOlderPage()
    if(document.querySelector('.abele-confirm__message'))throw Error('Unexpected warning while reading')
    session.resolveModel=()=>null
    const pending=session.sendMessage('Inspect the sample.').then(()=>false,e=>{if(e.name==='AbortError')return true;throw e})
    for(let i=0;i<200&&!document.querySelector('.abele-confirm__message');i++)await wait(50)
    const warning=document.querySelector('.abele-confirm__message')
    if(!warning?.textContent.includes('Obsidian'))throw Error('Missing send warning')
    const buttons=[...warning.closest('.modal').querySelectorAll('button')]
    if(!buttons.some(button=>button.textContent.trim()==='Load the whole chat'))throw Error('Missing full history action')
    buttons.find(button=>button.textContent.trim()==='Cancel').click()
    return JSON.stringify({firstScreenMs,transcriptBytes,screenshots,count,older,cancelled:await pending,paged:session.phoneHistoryPaged})
  }finally{
    if(tab)await chats.closeTab(tab)
    if(previous)chats.switchTab(previous)
    const folder=app.vault.getAbstractFileByPath(root)
    if(folder)await app.fileManager.trashFile(folder)
  }
 })()`,
      120000
    )
  )
  const result = JSON.parse(raw)
  console.info('PHONE_IMAGE_CHAT', result)
  expect(result).toMatchObject({
    transcriptBytes: 63100000,
    screenshots: 120,
    count: 6734,
    cancelled: true,
    paged: true,
  })
  expect(result.older).toBeGreaterThan(0)
}, 180000)
