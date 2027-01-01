import { pictureCallMessages } from './pictureCallMessages'
import { createFixtureTab } from './phoneFixtureWorkspace'
import { expect } from 'vitest'
import { evalLong } from './obsidianCli'
import { withEmulatedPhone } from './emulatedPhone'
import { shotDir } from './shots'
import { startPairedNode } from './pairedNode'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { prepareMeasuredLayout } from './freshLayout'

/** Synthetic saved calls and a synthetic node presenter; no provider is started. */
export async function checkToolFileLinks(node: boolean, phone: boolean) {
  const shots = shotDir('tool-file-links')
  const run = async () => {
    const paired = node ? await startPairedNode() : null
    try {
      if (paired) {
        for (const path of ['src/sample.ts', 'src/other.ts', 'Sample/single-read.md']) {
          const file = resolve(paired.state, '../sample-project', path)
          mkdirSync(dirname(file), { recursive: true })
          writeFileSync(
            file,
            Array.from({ length: 12 }, (_, i) => `// Sample line ${i + 1}`).join('\n')
          )
        }
      }
      const result = JSON.parse(
        await evalLong(`(async () => {
      const T=window.__abeleTest, chats=T.ChatService.getInstance(), prior=chats.activeTabId.value
      const wait=ms=>new Promise(r=>setTimeout(r,ms))
      const until=async(fn,expected,actual)=>{for(let i=0;i<120;i++){const v=fn();if(v)return v;await wait(50)}throw Error('Waited for '+expected+'; observed '+JSON.stringify(actual()))}
      const owned=(${createFixtureTab})(app.workspace, 'split');let tab,session,chatFile,restoreMeasuredLayout
      const node=${node}, paths=['Sample/read.md','Sample/written.md','Sample/created.md','Sample/'+('long-folder/').repeat(12)+'missing.md']
      const messages=paths.map((path,i)=>({id:'sample-file-'+i,role:'tool-call',timestamp:i+1,content:'',toolName:['read','write','create','read'][i],toolParams:{path,description:'A description instead of a path'},toolStatus:i===3?'rejected':'approved',toolResult:i===3?'File not found':'Sample raw result'}))
      messages.push({id:'sample-no-path',role:'tool-call',timestamp:6,content:'',toolName:'read',toolParams:{},toolStatus:'rejected',toolResult:'No path supplied'})
      if(node){messages[0].toolName='Read';messages[0].toolPath=paths[0];messages[0].toolParams={};messages[1].toolPaths=[paths[1],'src/second.ts'];paths.splice(2,0,'src/second.ts')}
      messages.splice(3,0,...[1,2].map(i=>({...messages[i],id:messages[i].id+'-repeat'})))
      const expandedPaths=messages.flatMap(m=>m.toolPaths||[m.toolPath||m.toolParams.path]).filter(Boolean)
      const singlePaths=['Sample/single-read.md','Sample/single-write.md','Sample/single-create.md','Sample/'+('long-folder/').repeat(12)+'single.md']
      const singles=singlePaths.flatMap((path,i)=>[
        {id:'single-call-'+i,role:'tool-call',timestamp:10+i*2,content:'',toolName:(node?['Read','Write','node_write','Read']:['read','write','create','read'])[i],toolParams:{path},toolStatus:'approved',toolResult:'Sample result'},
        {id:'single-answer-'+i,role:'assistant',timestamp:11+i*2,content:'Sample operation complete.'}
      ])
      const recentPaths=messages.slice(-3).flatMap(m=>m.toolPaths||[m.toolPath||m.toolParams.path]).filter(Boolean)
      messages.unshift(...singles);paths.splice(0,paths.length,...singlePaths,...recentPaths);expandedPaths.unshift(...singlePaths)
      if(node)messages.push({id:'sample-code-citation',role:'assistant',timestamp:30,content:'See [src/sample.ts:3-7](src/sample.ts:3-7), \`src/other.ts:9\`, and [the web revision](https://example.test/code).',toolName:undefined})
      const opened=[]
      const presenter={id:'sample-file-links-node',reference:{kind:'node-session',nodeId:'sample-node',registrationId:'sample-registration',sessionId:'sample-session',title:'Sample file calls'},label:{value:'Sample file calls'},provider:{value:'claude'},state:{value:'idle'},isStreaming:{value:false},connection:{state:{value:'connected'},error:{value:''}},error:{value:''},draft:{value:{text:'',attachments:[]}},queued:{value:[]},rejected:{value:[]},messages:{value:messages},projection:{value:{activeRuns:[],queuedInputs:[],children:{},artifacts:[],unknown:[],prompts:[]}},send:async()=>{},answer:async()=>{},cancelInput:async()=>{},interrupt:async()=>{},openResource:path=>opened.push(path),destroy:()=>{}}
      const pairing=${JSON.stringify(paired && { node: paired.node, registration: paired.registration, project: paired.project })}
      if(node){
        const client=T.NodeService.getInstance().connection(pairing.registration).client
        const rows=await client.repository.worktrees({project_id:pairing.project}),target=rows.entries.find(row=>row.kind==='root')
        presenter.reference.nodeId=pairing.node;presenter.reference.registrationId=pairing.registration
        presenter.binding={value:{project_id:pairing.project,target:{kind:'worktree',worktree_id:target.worktree_id}}}
      }
      const openedFile=path=>app.workspace.getLeavesOfType('abele-node-file').find(leaf=>leaf.view.getState().target?.registrationId===pairing?.registration&&leaf.view.getState().path===path)
      const follow=async(path,activate)=>{activate();const leaf=await until(()=>openedFile(path.replace(/:\\d+(?:-\\d+)?$/,'')), 'node file '+path, ()=>({
        leaves:app.workspace.getLeavesOfType("abele-node-file").map(one=>{
          const state=one.view.getState();return {kind:state.kind,path:state.path,registrationId:state.target?.registrationId,hostFile:state.hostFile}
        })
      }));opened.push(path);leaf.detach();await app.workspace.revealLeaf(owned)}
      const root=()=>owned.view.containerEl
      const links=()=>[...root().querySelectorAll('.abele-chat-tool-files [role="link"]')].filter(el=>el.getBoundingClientRect().width)
      const linkTitles=()=>links().map(el=>el.title)
      const runRows=()=>[...root().querySelectorAll('[data-run-ids]')]
      const runIds=()=>runRows().map(el=>el.dataset.runIds)
      const shot=async state=>{await wait(150);require('fs').writeFileSync(${JSON.stringify(shots + '/')}+(node?'node-':'chat-')+${JSON.stringify(phone ? 'phone-' : 'desktop-')}+state+'.png',(await require('@electron/remote').getCurrentWebContents().capturePage()).toPNG())}
      try {
        restoreMeasuredLayout=await (${prepareMeasuredLayout.toString()})(app.workspace,{
          mode:${JSON.stringify(phone ? 'phone' : 'desktop')},leaf:owned,
          ${phone ? 'minWidth:300' : 'width:760,tolerance:1'}
        })
        if(node){tab=presenter.id;chats.nodeSessions.set(tab,presenter);chats.tabOrder.value=[...chats.tabOrder.value,tab];chats.activeTabId.value=tab}
        else {tab=chats.createTab();session=chats.getSession(tab);await session.addUserNote('Sample file operations');for(const message of messages)session.appendChatMessage(message);session.updateVisibleMessages()}
        await owned.setViewState({type:'abele-ai-sidebar-view',active:true})
        await until(()=>links().length===paths.length, 'initial folded links '+JSON.stringify(paths), linkTitles)
        if(node){
          const citation=path=>[...root().querySelectorAll("a[data-node-resource]")]
            .find(a=>a.isConnected&&a.getAttribute("data-node-resource")===path)
          for(const path of ["src/sample.ts:3-7","src/other.ts:9"]){
            // Revealing the chat after closing a file can replace its rendered Markdown.
            // Resolve the anchor again, as a person tapping the newly shown chat would.
            const link=await until(()=>citation(path), 'citation '+path, ()=>root().querySelectorAll('a[data-node-resource]').length)
            await follow(path,()=>link.click())
          }
          const first=await until(()=>citation("src/sample.ts:3-7"), 'citation after returning to chat', ()=>root().querySelectorAll('a[data-node-resource]').length)
          first.scrollIntoView({block:"center"})
          await shot("code-citations")
        }
        const paneWidth=owned.containerEl.getBoundingClientRect().width
        if(!${phone}&&Math.abs(paneWidth-760)>=1)throw Error('Unexpected file-link pane width: '+paneWidth)
        const folded=links().map(el=>el.textContent)
        const singleGeometry=()=>singlePaths.map(path=>{
          const el=links().find(el=>el.title===path),row=el?.closest('.tree-item-self'),name=row?.querySelector('.abele-tree-item__text')
          if(!row||!name)return false
          const a=name.getBoundingClientRect(),b=el.getBoundingClientRect(),r=row.getBoundingClientRect()
          return Math.abs(a.top-b.top)<2&&b.left>=a.right&&b.width>30&&b.right<=r.right+1&&el.title===path
        })
        const geometry=singleGeometry()
        const clipped=()=>links().filter(el=>{
          if(el.closest('.abele-chat-run__inline-file'))return false
          if(node&&el.closest('.abele-chat-tool-files_inline')){
            const style=getComputedStyle(el)
            if(!el.title||el.title!==el.textContent||style.textOverflow!=='ellipsis'||style.whiteSpace!=='nowrap'||style.overflow!=='hidden')throw Error('Compact path lost its full tooltip or ellipsis')
            return el.clientWidth<30
          }
          return el.scrollWidth>el.clientWidth+1
        }).map(el=>el.textContent)
        const foldedClipped=clipped()
        await shot('folded-long-missing')
        links()[0].scrollIntoView({block:'start'});await shot('folded-single-actions')
        links()[links().length-1].scrollIntoView({block:'end'});await shot('folded-multi-file')
        if(node)await follow(paths[0],()=>links()[0].dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})))
        root().querySelectorAll('.abele-chat-run > .tree-item-self').forEach(el=>el.click())
        await until(()=>root().querySelector('.abele-chat-run__calls .abele-chat-tool-files'), 'expanded file links', linkTitles)
        const expanded=links().map(el=>el.textContent)
        const expandedClipped=clipped()
        const cramped=links().filter(el=>el.textContent.length>80&&el.getBoundingClientRect().width<80).map(el=>el.textContent)
        const squeezed=links().filter(el=>{
          const line=el.closest('.abele-chat-msg__tool-line'), name=line.querySelector('.abele-chat-msg__tool-name')
          if(node&&name)throw Error('Compact file call repeats its action name')
          if(!node&&!name)throw Error('File call action name missing')
          const files=el.closest('.abele-chat-tool-files').getBoundingClientRect(),row=line.getBoundingClientRect()
          return (name&&name.scrollWidth>name.clientWidth+1)||(node ? files.left<row.left-1||files.right>row.right+1 : files.width<row.width-1)
        }).map(el=>el.textContent)
        const cutNames=[...root().querySelectorAll('.abele-chat-msg__tool-name')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.textContent)
        await shot('expanded-long-missing')
        links()[links().length-1].scrollIntoView({block:'end'});await shot('expanded-multi-file')
        let reopened=folded,reopenedGeometry=geometry
        if(!node){await session.save();chatFile=session.currentChatFile.value;await chats.closeTab(tab);await chats.openChatFile(chatFile);session=chats.getSessionByFile(chatFile.path);tab=session.id;await until(()=>links().length===paths.length, 'reopened folded links '+JSON.stringify(paths), linkTitles);reopened=links().map(el=>el.textContent);reopenedGeometry=singleGeometry();await shot('reopened')}
        if(!node){
          const source=['Images/Cloud study.png','Images/Pine ridge.webp','Images/River bend.png','Images/Evening sky.jpg','Images/Stone bridge.png']
          for(const [index,state] of ['running','done','failed'].entries()){
            const id='picture-'+state
            for(const message of (${pictureCallMessages.toString()})(state,source,index))session.appendChatMessage(message)
            session.updateVisibleMessages()
            const pictureRow=()=>runRows().find(el=>el.dataset.runIds===id)
            const heading=await until(()=>pictureRow()?.querySelector('.tree-item-self'), 'standalone heading for '+id, runIds)
            heading.scrollIntoView({block:'center'})
            const foldedFiles=()=>pictureRow()?.querySelector('.abele-tool-preview .abele-chat-tool-files')
            const expandedFiles=()=>pictureRow()?.querySelector('.abele-chat-run__calls .abele-chat-tool-files')
            const titles=el=>[...el?.querySelectorAll('[role="link"]')??[]].map(link=>link.title)
            const more=()=>foldedFiles()?.querySelector('.abele-chat-tool-files__more')?.textContent
            await until(()=>titles(foldedFiles()).length===3&&more()==='+2',
              'three folded links and +2 for '+id, ()=>({links:titles(foldedFiles()),more:more(),runs:runIds()}))
            await shot('pictures-'+state+'-folded')
            heading.click()
            await until(()=>titles(expandedFiles()).length===5, 'five expanded links for '+id,
              ()=>({links:titles(expandedFiles()),folded:titles(foldedFiles()),runs:runIds()}))
            await shot('pictures-'+state+'-expanded')
          }
        }
        return JSON.stringify({paths,expandedPaths,folded,expanded,reopened,opened,geometry,reopenedGeometry,foldedClipped,expandedClipped,cramped,squeezed,cutNames})
      } finally {
        if(node)for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.view.getState().target?.registrationId===pairing.registration)leaf.detach()
        if(node){chats.nodeSessions.delete(tab);chats.tabOrder.value=chats.tabOrder.value.filter(id=>id!==tab)}else{if(tab)await chats.closeTab(tab);if(chatFile)await app.vault.delete(chatFile)}
        chats.activeTabId.value=prior;owned.detach();await restoreMeasuredLayout?.()
      }
    })()`)
      )
      const names = result.paths.map((path: string) => path.split('/').pop()!.replace(/\.md$/i, ''))
      expect(result.folded).toEqual(names)
      expect(result.expanded).toEqual(result.expandedPaths)
      expect(result.reopened).toEqual(names)
      expect(result.geometry).toEqual([true, true, true, true])
      expect(result.reopenedGeometry).toEqual([true, true, true, true])
      expect(result.foldedClipped).toEqual([])
      expect(result.expandedClipped).toEqual([])
      expect(result.cramped).toEqual([])
      expect(result.squeezed).toEqual([])
      expect(result.cutNames).toEqual([])
      if (node)
        expect(result.opened).toEqual(['src/sample.ts:3-7', 'src/other.ts:9', result.paths[0]])
    } finally {
      await paired?.close()
    }
  }
  if (phone) await withEmulatedPhone(run)
  else await run()
}
