import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { onPhone, targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { withNativeInput } from './helpers/nativeInput'

targets('desktop', 'phone')
const shots = shotDir('chat-image-paging')
const available = isObsidianRunning() && hasTestApi()

describe.skipIf(!available)('pictures across a long conversation', () => {
  it.each(onPhone() ? ['phone'] : ['desktop', 'emulated phone'])(
    'pages attachments, reply embeds and tool results on %s',
    async (layout) => {
      const run = async () =>
        withNativeInput(async () =>
          JSON.parse(
            await evalLong(
              `(async () => {
          const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
          const until = async fn => { for(let i=0;i<160;i++){const value=fn();if(value)return value;await wait(50)}throw Error('Picture state did not appear') }
          const chats=window.__abeleTest.ChatService.getInstance()
          const previous=chats.activeTabId.value, previousLeaf=app.workspace.activeLeaf
          const tab=chats.createTab(), session=chats.getSession(tab), root='SampleChatImagePaging'
          let leaf, ownedRoot=false
          try {
            await app.vault.createFolder(root)
            ownedRoot=true
            const canvas=document.createElement('canvas');canvas.width=160;canvas.height=100
            const paths=[]
            for(let i=0;i<3;i++) {
              const ctx=canvas.getContext('2d');ctx.fillStyle=['#aabbcc','#bbccaa','#ccaabb'][i];ctx.fillRect(0,0,160,100)
              ctx.fillStyle='#000';ctx.font='24px sans-serif';ctx.fillText('Sample '+(i+1),20,60)
              const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
              const path=root+'/sample-'+i+'.png';paths.push(path)
              await app.vault.createBinary(path,await blob.arrayBuffer())
            }
            const rows=[{v:2,k:'meta',type:'abele-chat',title:'Sample long image conversation',created:'2034-01-01',activeLeafId:'sample-179'}]
            for(let i=0;i<180;i++)rows.push({k:'msg',id:'sample-'+i,parentId:i?'sample-'+(i-1):undefined,role:i===179?'tool-call':i%2?'assistant':'user',content:i===90?'![['+paths[1]+']]':'Sample conversation text. '.repeat(30),timestamp:i+1,
              ...(i===0?{attachments:[paths[0]]}:{}),
              ...(i===179?{toolName:'read_image',toolStatus:'approved',toolParams:{path:paths[2]},toolResult:'Sample image read'}:{})})
            const file=await app.vault.create(root+'/sample.abchat',rows.map(row=>JSON.stringify(row)).join('\\n')+'\\n')
            await session.load(file);session.save=async()=>{}
            leaf=(${createFixtureTab})(app.workspace,'split')
            await leaf.setViewState({type:'abele-ai-sidebar-view',active:true})
            const thumbnail=await until(()=>leaf.view.containerEl.querySelector('.abele-chat-msg__image-preview'))
            thumbnail.click()
            const viewer=await until(()=>document.querySelector('.abele-gallery-viewer'))
            const position=()=>viewer.querySelector('.abele-gallery-viewer__info').textContent.split(' · ')[0]
            await until(()=>position()==='3 / 3')
            const key=async name=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));await wait(100)}
            viewer.querySelector('.abele-gallery-viewer__nav--prev').click();await until(()=>position()==='2 / 3')
            viewer.querySelector('.abele-gallery-viewer__nav--next').click();await until(()=>position()==='3 / 3')
            await key('ArrowLeft');if(position()!=='2 / 3')throw Error('Previous image missing')
            const image=viewer.querySelector('img');await image.decode();await wait(350)
            const shot=${JSON.stringify(shots + '/')}+${JSON.stringify(layout)}+'-2-of-3.png'
            if(${onPhone()})await window.__e2eHost.shot(shot)
            else {const pixels=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(shot,pixels.toPNG())}
            await key('+');const zoomed=image.style.transform
            await key('ArrowLeft');if(position()!=='1 / 3'||viewer.querySelector('img').style.transform===zoomed)throw Error('Paging did not reset zoom')
            await key('ArrowLeft');if(position()!=='3 / 3')throw Error('Previous did not wrap')
            await key('ArrowRight');if(position()!=='1 / 3')throw Error('Next did not wrap')
            const frame=viewer.querySelector('.abele-gallery-viewer__image-wrap')
            const swipe=async dx=>{
              const box=frame.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2
              if(${onPhone()})await window.__e2eHost.swipe(x,y,x+dx,y,{velocity:180})
              else {
                const cdp=require('@electron/remote').getCurrentWebContents().debugger
                const own=!cdp.isAttached();if(own)cdp.attach('1.3')
                try {
                  await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
                  await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx,y,id:1}]})
                  await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
                } finally {if(own)cdp.detach()}
              }
              await wait(100)
            }
            await swipe(-90);if(position()!=='2 / 3')throw Error('Forward swipe failed')
            await swipe(90);if(position()!=='1 / 3')throw Error('Backward swipe failed')
            await key('Escape')
            return {position:'1 / 3',shot}
          } finally {
            document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
            if(leaf)leaf.detach()
            await chats.closeTab(tab);if(previous)chats.switchTab(previous)
            if(previousLeaf?.view.containerEl.isConnected)app.workspace.setActiveLeaf(previousLeaf,{focus:false})
            const folder=ownedRoot&&app.vault.getAbstractFileByPath(root);if(folder)await app.vault.delete(folder,true)
          }
        })()`,
              120_000
            )
          )
        )
      const result = layout === 'emulated phone' ? await withEmulatedPhone(run) : await run()
      expect(result.position).toBe('1 / 3')
    },
    180_000
  )
})
