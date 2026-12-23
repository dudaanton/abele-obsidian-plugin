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
