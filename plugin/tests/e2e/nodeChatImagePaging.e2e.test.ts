import { describe, expect, it } from 'vitest'
import { evalLong, hasTestApi, isObsidianRunning } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { withNativeInput } from './helpers/nativeInput'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
import { nodeImageJournal } from '../helpers/nodeImageJournal'

targets('desktop', 'phone')
const shots = shotDir('node-chat-image-paging')
const available = isObsidianRunning() && hasTestApi()

describe.skipIf(!available)('node images in a long conversation', () => {
  it.each(onPhone() ? ['phone'] : ['desktop', 'emulated phone'])(
    'pages historical node images and file previews on %s',
    async (layout) => {
      const run = () =>
        withNativeInput(async () =>
          JSON.parse(
            await evalLong(
              `(async () => {
        const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
        let pictureState=()=>({})
        const until=async fn=>{for(let i=0;i<240;i++){const value=fn();if(value)return value;await wait(50)}throw Error('Node picture state did not appear: '+fn.toString()+'; state='+JSON.stringify(pictureState()))}
        const pages = window.__e2eHost?.surfaces ?? document;
        const api=window.__abeleTest,chats=api.ChatService.getInstance(),previous=chats.activeTabId.value,previousLeaf=app.workspace.activeLeaf
        const drawerWasCollapsed=app.workspace.rightSplit.collapsed
        const previousFiles=new Set(app.workspace.getLeavesOfType('abele-node-file'))
        const paths=['media/sample-first.png','media/sample-second.png','media/sample-third.png'],bytes=[]
        let fileLeaf
        try {
          app.workspace.rightSplit.collapse()
          await api.openNodeSessionFixture('empty',true,false,first=>(${nodeImageJournal})(first,paths))
          const p=chats.getNodeSession(chats.activeTabId.value)
          // The recent window is read from this device's journal after the tab is there.
          for(let i=0;i<240&&!(p.hasOlder.value&&p.messages.value.length);i++)await wait(50)
          await wait(600)
          const held=p.messages.value.length
          if(!p.hasOlder.value||p.messages.value.some(message=>message.content.includes(paths[0])))throw Error('The long node fixture did not open on its recent window: '+JSON.stringify({held,hasOlder:p.hasOlder.value,olderState:p.olderState.value,firstImage:p.messages.value.some(message=>message.content.includes(paths[0])),panes:[...pages.querySelectorAll('.abele-node-chat .abele-ai-chat__messages')].map(el=>({height:el.clientHeight,content:el.scrollHeight,top:el.scrollTop}))}))
          await chats.revealSidebar({focus:false})
          if(!p.hasOlder.value||p.messages.value.length!==held)throw Error('Revealing the node drawer expanded its recent history window')
          for(let i=0;i<3;i++) {
            const canvas=document.createElement('canvas');canvas.width=160;canvas.height=100
            const ctx=canvas.getContext('2d');ctx.fillStyle=['#aabbcc','#bbccaa','#ccaabb'][i];ctx.fillRect(0,0,160,100)
            ctx.fillStyle='#000';ctx.font='24px sans-serif';ctx.fillText('Node sample '+(i+1),8,60)
            bytes.push(new Uint8Array(await (await new Promise(r=>canvas.toBlob(r,'image/png'))).arrayBuffer()))
          }
          const reads=[],contentReads=[]
          const imagePort=()=>api.NodePathService.getInstance().model(p.reference.registrationId).port
          const client=imagePort().client
          pictureState=()=>{const viewer=pages.querySelector('.abele-gallery-viewer'),img=viewer?.querySelector('img');return {reads,contentReads,pathClientMatches:imagePort().client===client,binding:p.binding.value,viewer:!!viewer,loading:!!viewer?.querySelector('[aria-busy="true"]'),error:viewer?.querySelector('[role="alert"]')?.textContent,image:img&&{src:img.getAttribute('src'),currentSrc:img.currentSrc,complete:img.complete,width:img.naturalWidth,connected:img.isConnected}}}
          client.readFile=async(workspace,path)=>{reads.push([workspace,path]);const i=paths.indexOf(path);if(i<0)throw Error('Sample file missing');return {binary:true,content_id:'sample-content-'+i,size:bytes[i].length,too_large:false}}
          client.readContent=async(workspace,id,offset)=>{const i=Number(id.split('-').at(-1));contentReads.push({workspace,id,offset,size:bytes[i]?.length});return {offset,total:bytes[i].length,base64:btoa(String.fromCharCode(...bytes[i].slice(offset)))}}
          client.listFiles=async()=>({entries:paths.map(path=>({path,name:path.split('/').pop(),kind:'file'})),cursor:null})
          p.binding.value={project_id:'sample-project',target:{kind:'workspace',workspace_id:'sample-workspace'},incarnation:'sample-incarnation'}
          await wait(150)
          const root=await until(()=>pages.querySelector('.abele-node-chat'))
          const disclosure=root.querySelector('.abele-chat-run .abele-tree-item__self,.abele-chat-run .tree-item-self');disclosure?.click();await wait(100)
          const link=await until(()=>[...root.querySelectorAll('.abele-chat-msg__tool-summary')].find(el=>el.textContent.includes('sample-third.png')))
          link.click()
          const viewer=await until(()=>pages.querySelector('.abele-gallery-viewer'))
          const position=()=>viewer.querySelector('.abele-gallery-viewer__info').textContent.split(' · ')[0]
          await until(()=>position()==='3 / 3')
          const key=async name=>{pages.querySelector('.abele-gallery-viewer').ownerDocument.dispatchEvent(new KeyboardEvent('keydown',{key:name,bubbles:true,cancelable:true}));await wait(100)}
          await until(()=>viewer.querySelector('img')?.complete&&viewer.querySelector('img').naturalWidth)
          if(reads.length!==1||reads[0][1]!==paths[2])throw Error('Node pictures were read eagerly or from the wrong path')
          await key('ArrowLeft');await until(()=>position()==='2 / 3'&&viewer.querySelector('img')?.naturalWidth)
          await wait(350)
          const shot=${JSON.stringify(shots + '/')}+${JSON.stringify(layout)}+'-2-of-3.png'
          if(${onPhone()})await window.__e2eHost.shot(shot)
          else {const pixels=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(shot,pixels.toPNG())}
          await key('+');const zoomed=viewer.querySelector('img').style.transform
          await key('ArrowLeft');await until(()=>position()==='1 / 3'&&viewer.querySelector('img')?.naturalWidth)
          if(viewer.querySelector('img').style.transform===zoomed)throw Error('Node paging kept the previous zoom')
          await key('ArrowLeft');await until(()=>position()==='3 / 3'&&viewer.querySelector('img')?.naturalWidth)
          await key('ArrowRight');await until(()=>position()==='1 / 3'&&viewer.querySelector('img')?.naturalWidth)
          const frame=viewer.querySelector('.abele-gallery-viewer__image-wrap'),box=frame.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2
          const swipe=async dx=>{
            if(${onPhone()})await window.__e2eHost.swipe(x,y,x+dx,y,{velocity:180})
            else {const cdp=require('@electron/remote').getCurrentWebContents().debugger,own=!cdp.isAttached();if(own)cdp.attach('1.3');try{
              await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
              await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx,y,id:1}]})
              await nativeInputCommand(cdp,'Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
            }finally{if(own)cdp.detach()}}
          }
          await swipe(-90);await until(()=>position()==='2 / 3'&&viewer.querySelector('img')?.naturalWidth)
          await swipe(90);await until(()=>position()==='1 / 3'&&viewer.querySelector('img')?.naturalWidth)
          await key('Escape');await until(()=>!pages.querySelector('.abele-gallery-viewer'))
          if(p.messages.value.length!==held)throw Error('Opening the gallery expanded the chat message window')
          fileLeaf=(${createFixtureTab})(app.workspace,'split')
          await fileLeaf.setViewState({type:'abele-node-file',state:{kind:'file',target:{nodeId:p.reference.nodeId,registrationId:p.reference.registrationId,projectId:'sample-project',kind:'workspace',id:'sample-workspace'},path:paths[1]},active:true})
          const preview=await until(()=>fileLeaf.view.containerEl.querySelector('.abele-file-view img'))
          await preview.decode();preview.click()
          const fileViewer=await until(()=>pages.querySelector('.abele-gallery-viewer'))
          await until(()=>fileViewer.querySelector('.abele-gallery-viewer__info').textContent.startsWith('2 / 3'))
          await key('ArrowRight');await until(()=>fileViewer.querySelector('.abele-gallery-viewer__info').textContent.startsWith('3 / 3'))
          return {shot,images:3,readsFromNode:reads.every(([workspace])=>workspace==='sample-workspace')}
        } finally {
          pages.querySelector('.abele-gallery-viewer')?.ownerDocument.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
          if(fileLeaf)fileLeaf.detach()
          for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(!previousFiles.has(leaf))leaf.detach()
          await api.closeNodeSessionFixture()
          if(previous)chats.switchTab(previous)
          if(previousLeaf?.view.containerEl.isConnected)app.workspace.setActiveLeaf(previousLeaf,{focus:false})
          if(drawerWasCollapsed)app.workspace.rightSplit.collapse()
          else app.workspace.rightSplit.expand()
        }
      })()`,
              120_000
            )
          )
        )
      const result = layout === 'emulated phone' ? await withEmulatedPhone(run) : await run()
      expect(result.images).toBe(3)
      expect(result.readsFromNode).toBe(true)
    },
    180_000
  )
})
