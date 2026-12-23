import { modalMotion } from './helpers/modalMotion'
import { modalDismiss } from './helpers/modalDismiss'
import { expect, it } from 'vitest'
import { resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { evalAsync } from './helpers/githubLive'
import { evalLong, evalRaw } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { withNode } from './helpers/nodeAccessFixture'
import { nodeFixtureRegistryCleanup } from './helpers/nodePathRegistry'

// The node daemon runs beside the app under test, so the phone is its emulated layout here.
targets('desktop')
const shots = shotDir('abele-node-access')
const prelude = `const T=window.__abeleTest,chats=T.ChatService.getInstance(),nodes=T.NodeService.getInstance();const wait=ms=>new Promise(r=>setTimeout(r,ms));const until=async(f,what)=>{for(let i=0;i<300;i++){const v=f();if(v)return v;await wait(50)}throw Error('Did not settle: '+(what||f.toString()))};const visible=s=>[...document.querySelectorAll(s)].find(el=>el.getBoundingClientRect().width>0&&getComputedStyle(el).visibility!=='hidden'&&!el.closest('.workspace-leaf.mod-hidden'));const button=(root,text)=>[...root.querySelectorAll('button')].find(b=>b.textContent.trim()===text&&b.getBoundingClientRect().width>0);`

/** A picture of the whole window, as the person would see it now. */
const capture = (name: string) =>
  evalAsync<string>(
    `(async()=>{await new Promise(r=>setTimeout(r,300));const image=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(resolve(shots, `2026-10-15-node-access-${name}.png`))},image.toPNG());return JSON.stringify('captured')})()`
  )

interface Turn {
  calls: { name: string; result: string; refusal?: { kind: string; node_id: string } }[]
  error?: string
}

/** One turn of the chat, driven by a scripted model that makes these calls in order. */
const chatTurn = (path: string, steps: string) => `(async()=>{
  const T=window.__abeleTest,session=T.ChatService.getInstance().getSessionByFile(${JSON.stringify(path)});
  const realFetch=window.fetch,endpoint='https://sample-node-access-model.invalid/v1',out={calls:[]};
  const steps=${steps};let n=0;
  session.resolveModel=()=>({id:'sample',name:'Sample',baseUrl:endpoint,apiKey:'none',contextWindow:100000,maxTokens:1000,supportsReasoning:false});
  for(const key of ['generateTitle','generateSummary','generateRecap','autoCompactIfNeeded'])session.summarizer[key]=async()=>{};
  window.fetch=async(url,init)=>{
    if(typeof url!=='string'||!url.startsWith(endpoint))return realFetch(url,init);
    const step=n<steps.length?steps[n]:null;n++;
    const delta=step?{tool_calls:[{index:0,id:'sample-call-'+Date.now()+'-'+n,type:'function',function:{name:step.name,arguments:JSON.stringify(step.params)}}]}:{content:'Done.'};
    const enc=new TextEncoder();
    return new Response(new ReadableStream({start(c){for(const chunk of [{choices:[{delta}]},{choices:[{delta:{},finish_reason:step?'tool_calls':'stop'}]}])c.enqueue(enc.encode('data: '+JSON.stringify(chunk)+'\\n\\n'));c.enqueue(enc.encode('data: [DONE]\\n\\n'));c.close()}}),{status:200,headers:{'Content-Type':'text/event-stream'}});
  };
  try{
    const before=session.allMessages.value.length;
    await session.sendMessage('Read the sample file in the project on the node.');
    const deadline=Date.now()+90000;
    while(session.pendingToolCalls?.value.length||session.isStreaming?.value||session.isExecutingTool?.value){
      if(Date.now()>deadline)throw Error('Scripted node turn did not finish');
      await new Promise(r=>setTimeout(r,25));
    }
    if(session.error.value)out.error=String(session.error.value);
    for(const m of session.allMessages.value.slice(before))if(m.role==='tool-call'&&m.toolResult!==undefined)out.calls.push({name:m.toolName,result:String(m.toolResult),refusal:m.nodeAccessRefusal});
  }finally{window.fetch=realFetch}
  return JSON.stringify(out)
})()`

/**
 * The whole way from a refusal to a working call, as the person goes it: the agent is refused,
 * the line under its call says where by name, one press opens this chat's node access with that
 * place chosen, Add gives it, the line says so, and the agent asked again reads the file. Then
 * the other way in: the node panel's row menu gives a second chat access, chosen from a list that
 * puts the open chat first and tells chats apart.
 */
async function refusalToGrant(form: 'desktop' | 'phone') {
  await withNode(async ({ port, token, repo }) => {
    const otherProject = resolve(repo, '../sample-library')
    mkdirSync(otherProject)
    const stamp = Date.now()
    const chat = `Sample node access ${stamp}.abchat`
    let registration = '',
      agentId = '',
      second = ''
    try {
      const setup = evalAsync<{
        registration: string
        project: string
        worktree: string
        agent: string
      }>(
        `(async()=>{${prelude}
        const node=await nodes.add('Sample workstation','http://127.0.0.1:${port}',${JSON.stringify(token)}),client=nodes.connection(node.id).client;
        await until(()=>client.connected,'node connected');
        const project=await client.registerProject(${JSON.stringify(repo)},'untrusted');
        const worktree=(await client.repository.worktrees({project_id:project.project_id})).entries[0];
        const agent=T.AgentRegistry.getInstance().create({name:'Sample node access agent'});
        await chats.openChatFile(await app.vault.create(${JSON.stringify(chat)},JSON.stringify({v:2,k:'meta',type:'abele-chat',agentId:agent.id,providerId:'',modelId:'',title:'Sample node access',created:'2026-01-01'})+'\\n'));
        const session=chats.getSessionByFile(${JSON.stringify(chat)});session.permissionMode.value='allow-all';
        // A chat with no folders has no node tools. Give a different folder Read so the
        // requested folder exercises the ordinary out-of-scope refusal and grant path.
        if(session.getToolMode('node_read')!=='off')throw Error('Node tools enabled without access');
        const other=await client.registerProject(${JSON.stringify(otherProject)},'untrusted');
        await T.giveNodeChatAccess(session,{kind:'project',node_id:node.expectedNodeId,project_id:other.project_id,access:'read'});
        await chats.revealSidebar({focus:false});
        return JSON.stringify({registration:node.id,project:project.project_id,worktree:worktree.worktree_id,agent:agent.id})
      })()`
      )
      registration = setup.registration
      agentId = setup.agent
      const read = `{name:'node_read',params:{node:${JSON.stringify(registration)},project:${JSON.stringify(setup.project)},workspace:${JSON.stringify(setup.worktree)},target_kind:'worktree',path:'sample.txt'}}`

      // Refused: the agent reads why in words, the call keeps the coded refusal.
      const refused = evalAsync<Turn>(chatTurn(chat, `[{name:'open_nodes',params:{}},${read}]`))
      expect(refused.error, JSON.stringify(refused)).toBeUndefined()
      const call = refused.calls.at(-1)!
      expect(call, JSON.stringify(refused)).toBeDefined()
      expect(call.name).toBe('node_read')
      expect(call.result).toMatch(/this chat needs node access|not in this chat's node access/)
      expect(call.refusal?.kind, JSON.stringify(refused)).toBe('no-access')

      // The line under the call names the place, not its ids, and offers the one press.
      const line = evalAsync<string>(
        `(async()=>{${prelude}
        const line=await until(()=>[...document.querySelectorAll('.abele-ai-chat .abele-node-refusal')].find(el=>el.getBoundingClientRect().width>0&&el.textContent.includes('sample-app')),'refusal line');
        line.scrollIntoView({block:'center'});
        const box=line.getBoundingClientRect();if(box.right>innerWidth+1||box.left<-1)throw Error('Refusal line leaves the window: '+JSON.stringify(box));
        const press=button(line,'Give this chat access');if(!press)throw Error('No way through on the line: '+line.textContent);
        if(document.body.classList.contains('is-phone')&&press.getBoundingClientRect().width<box.width*0.6)throw Error('Phone button is not the row wide');
        return JSON.stringify(line.textContent.trim())
      })()`
      )
      expect(line).toContain('No access to sample-app / main on the Sample workstation node')
      expect(line).not.toContain(setup.project)
      await capture(`refusal-${form}`)

      // Open this chat's node access; its searchable picker offers the requested folder and branch.
      evalAsync(
        `(async()=>{${prelude}
        const line=[...document.querySelectorAll('.abele-ai-chat .abele-node-refusal')].find(el=>el.getBoundingClientRect().width>0);
        button(line,'Give this chat access').click();
        const add=await until(()=>visible('.abele-node-scope-editor__add:not(:disabled)'),'node access opened');
        await wait(300);
        add.click();
        const selected=await until(()=>[...document.querySelectorAll('.abele-node-folder-choice')].find(item=>item.textContent.includes('Sample workstation')&&item.textContent.includes('sample-app')&&item.textContent.includes('main')),'refused place offered');
        const shown=selected.textContent;
        if(shown.includes('refs/heads/'))throw Error('Branch is shown as a full ref: '+shown);
        return JSON.stringify(shown)
      })()`
      )
      await capture(`grant-dialog-${form}`)
      // Where the form landed: every field clear of the scrollbar, and Add access in view.
      evalAsync(
        `(async()=>{${prelude}
        const add=visible('.abele-node-scope-editor__add'),editor=add.closest('.abele-node-scope-editor');
        await wait(400);const body=add.closest('.abele-chat-setup__body'),box=body.getBoundingClientRect(),inner={left:box.left+body.clientLeft,right:box.left+body.clientLeft+body.clientWidth,top:box.top,bottom:box.top+body.clientHeight};
        for(const el of [add]){const r=el.getBoundingClientRect();if(r.right>inner.right+0.5||r.left<inner.left-0.5)throw Error('Runs under the scrollbar or past the edge: '+(el.textContent||el.value)+' '+JSON.stringify({r,inner}))}
        const a=add.getBoundingClientRect();if(a.top<inner.top||a.bottom>inner.bottom)throw Error('Add access is not in view when the place lands: '+JSON.stringify({a,inner}));
        return JSON.stringify('in view')
      })()`
      )
      evalAsync(
        `(async()=>{${prelude}
        const chosen=[...document.querySelectorAll('.abele-node-folder-choice')].find(item=>item.textContent.includes('Sample workstation')&&item.textContent.includes('sample-app')&&item.textContent.includes('main'));
        if(!chosen)throw Error('Refused place is missing from the folder picker');
        chosen.click();
        const session=chats.getSessionByFile(${JSON.stringify(chat)});
        await until(()=>session.overrides.value.nodeScope?.length===2,'access added');
        const modal=document.querySelector('.abele-chat-setup').closest('.modal');const close=[...(${modalDismiss})(modal, true)].find(b=>b.getBoundingClientRect().width>0);if(close)close.click();else modal.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
        await until(()=>!visible('.abele-node-scope-editor'),'dialog closed');
        await until(()=>[...document.querySelectorAll('.abele-ai-chat .abele-node-refusal')].some(el=>el.getBoundingClientRect().width>0&&el.textContent.includes('Access given. Ask the agent to try again')),'line says given');
        // Giving access updates the refusal synchronously; catalogue names settle later.
        const access=await until(()=>{const label=visible('.abele-ai-chat .abele-chat-input__scope')?.getAttribute('aria-label')||'';return label.includes('sample-app')&&label.includes('worktree main')?label:undefined},'access button names sample-app and main');
        if(access.includes(${JSON.stringify(setup.project)}))throw Error('Access button exposes an opaque identity: '+access);
        return JSON.stringify(access)
      })()`
      )
      await capture(`refusal-given-${form}`)

      // Asked again, the same call reads the file.
      const retried = evalAsync<Turn>(chatTurn(chat, `[${read}]`))
      expect(retried.error, JSON.stringify(retried)).toBeUndefined()
      expect(retried.calls[0].result, JSON.stringify(retried)).toContain('first line')
      expect(retried.calls[0].refusal).toBeUndefined()

      // Presentation fixtures change catalogue words, never the saved grant or real Git state.
      for (const variant of ['short', 'long', 'missing'] as const) {
        evalAsync(`(async()=>{${prelude}
          const client=nodes.connection(${JSON.stringify(registration)}).client;
          if(!window.__scopeCatalogueRestore)window.__scopeCatalogueRestore={client,projects:client.listProjects,worktrees:client.repository.worktrees};
          const saved=window.__scopeCatalogueRestore;
          client.listProjects=${variant === 'missing' ? 'async()=>[]' : 'saved.projects'};
          client.repository.worktrees=async()=>({entries:${variant === 'missing' ? '[]' : `[{worktree_id:${JSON.stringify(setup.worktree)},branch:${JSON.stringify(variant === 'short' ? 'refs/heads/main' : 'refs/heads/feature/a-very-long-branch-name-for-the-access-label-without-opaque-identities')},path_label:'sample-app'}]`}});
          const wanted=${JSON.stringify(variant === 'short' ? 'worktree main' : 'worktree feature/a-very-long-branch-name')};
          await until(()=>visible('.abele-ai-chat .abele-chat-input__scope')?.getAttribute('aria-label')?.includes(wanted),'fresh access words');
          const scope=visible('.abele-ai-chat .abele-chat-input__scope'),box=scope.getBoundingClientRect();
          if(box.left<0||box.right>innerWidth+1)throw Error('Access label leaves viewport');
          // A phone has no hover. Open the real access window on both layouts instead.
          scope.click();
          const editor=await until(()=>visible('.abele-node-scope-editor'),'access window open');
          const expected=${JSON.stringify(variant === 'short' ? 'main' : 'feature/a-very-long-branch-name-for-the-access-label-without-opaque-identities')};
          const place=await until(()=>[...editor.querySelectorAll('.abele-scope-mgr__entry-path')].find(el=>el.textContent.includes(expected)),'visible access place '+expected);
          const row=place.closest('.abele-scope-mgr__entry');
          if(${variant === 'missing'})await until(()=>row.classList.contains('abele-node-scope-editor__missing'),'missing style');
          if(place.querySelector('.abele-node-scope-editor__name')?.textContent.trim()!=='sample-app')throw Error('Folder is not primary');
          if(place.textContent.includes('Sample workstation'))throw Error('Single node consumes row width');
          const folder=place.querySelector('.abele-node-scope-editor__name'),branch=place.querySelector('.abele-node-scope-editor__branch');
          if(folder.clientWidth<folder.scrollWidth)throw Error('Short folder name is clipped');
          if(branch.clientWidth<24)throw Error('Branch has no readable width');
          if(${variant === 'missing'}){
            if(!row.querySelector('.abele-obsidian-icon__icon svg.lucide-folder-x'))throw Error('Missing warning absent');
            if(getComputedStyle(row.querySelector('.abele-scope-mgr__entry-remove')).opacity!=='1')throw Error('Missing remove hidden');
            if(!place.title.includes('This folder is no longer on Sample workstation.'))throw Error('Missing explanation absent');
          }else if(!place.title.includes('Sample workstation / sample-app / '+expected))throw Error('Full tooltip absent');
          ${modalMotion}
          await modalReady(place.closest('.modal'));
          place.scrollIntoView({block:'center',behavior:'instant'});
          await modalReady(place);
          const r=place.getBoundingClientRect();
          if(r.width<=0||r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth+1)throw Error('Named access place is not visible: '+place.textContent);
          if(place.textContent.includes(${JSON.stringify(setup.worktree)})||place.textContent.includes(${JSON.stringify(setup.project)}))throw Error('Access window exposes opaque identities');
          return JSON.stringify(true)
        })()`)
        await capture(`label-${variant}-${form}`)
        evalAsync(`(async()=>{${prelude}
          const modal=visible('.abele-node-scope-editor').closest('.modal');
          const close=(${modalDismiss})(modal);
          if(close)close.click();else modal.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
          await until(()=>!visible('.abele-node-scope-editor'),'access window closed');
          return JSON.stringify(true)
        })()`)
      }
      evalAsync(
        `(async()=>{const saved=window.__scopeCatalogueRestore;saved.client.listProjects=saved.projects;saved.client.repository.worktrees=saved.worktrees;delete window.__scopeCatalogueRestore;return JSON.stringify(true)})()`
      )

      // The node panel's way in, for another chat: the open one first and marked, each told
      // apart by its agent and last question; the folder and branch by name; a notice after.
      second = evalAsync<string>(
        `(async()=>{${prelude}
        const id=await chats.newTab();const other=chats.getAllSessions().find(s=>s.id===id);other.chatTitle.value='Sample second chat';
        await chats.revealSidebar({focus:false});
        for(const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))leaf.detach();
        app.commands.executeCommandById('abele:open-node');
        const leaf=await until(()=>app.workspace.getLeavesOfType('abele-node-sidebar')[0],'node pane');
        await leaf.view.setState({registrationId:${JSON.stringify(registration)}},{});
        await app.workspace.revealLeaf(leaf);
        // The panel's one place, the worktree main of sample-app, and its menu beside it.
        const place=await until(()=>[...document.querySelectorAll('.abele-node-sidebar .abele-node-place')].find(p=>p.getBoundingClientRect().width>0),'place row');
        const isMain=()=>place.querySelector('.abele-node-place__name')?.textContent.trim()==='main'&&place.querySelector('.abele-node-place__where')?.textContent.trim()==='sample-app';
        if(!isMain()){
          place.querySelector('.abele-node-place__row').click();
          const pick=await until(()=>[...document.querySelectorAll('.suggestion-item')].find(i=>i.querySelector('.suggestion-title')?.textContent==='sample-app / main'),'place search');
          pick.click();
          await until(isMain,'worktree main chosen');
        }
        place.querySelector(':scope > .abele-obsidian-icon').click();
        const item=await until(()=>[...document.querySelectorAll('.menu-item')].find(i=>i.textContent.includes('Give a chat access…')),'menu item');
        item.click();
        const picker=await until(()=>[...document.querySelectorAll('.prompt-input')].find(input=>input.placeholder==='Which chat gets access'),'chat picker opened');
        const rows=await until(()=>{const r=[...picker.closest('.prompt').querySelectorAll('.suggestion-item')];return r.length>=2&&r},'chat picker');
        if(!rows[0].textContent.includes('Sample second chat')||!rows[0].textContent.includes('Open now')||!rows[0].textContent.includes('no questions yet'))throw Error('Open chat is not first: '+rows[0].textContent);
        const first=rows.find(r=>r.textContent.includes('Sample node access'));
        if(!first||!first.textContent.includes('Sample node access agent')||!first.textContent.includes('Read the sample file'))throw Error('Chats are not told apart: '+(first&&first.textContent));
        if(![...first.querySelectorAll('[aria-label]')].some(el=>el.getAttribute('aria-label').includes('Already has access to sample-app / main')))throw Error('Existing access not marked: '+first.textContent);
        return JSON.stringify(id)
      })()`
      )
      await capture(`chat-picker-${form}`)
      evalAsync(
        `(async()=>{${prelude}
        document.querySelector('.prompt-input[placeholder="Which chat gets access"]').closest('.prompt').querySelector('.suggestion-item').click();
        const dialog=await until(()=>[...document.querySelectorAll('.modal')].find(m=>m.getBoundingClientRect().width>0&&m.textContent.includes('Give a chat access')),'grant dialog');
        if(!dialog.textContent.includes('Folder: sample-app')||!dialog.textContent.includes('Worktree: main')||!dialog.textContent.includes('Sample workstation'))throw Error('Grant dialog does not name the place: '+dialog.textContent);
        if(dialog.querySelector("select")?.value!=="read")throw Error("New folder access must start at Read");
        if(dialog.textContent.includes(${JSON.stringify(setup.worktree)}))throw Error('Grant dialog shows an id: '+dialog.textContent);
        return JSON.stringify('dialog')
      })()`
      )
      await capture(`panel-grant-dialog-${form}`)
      evalAsync(
        `(async()=>{${prelude}
        const dialog=[...document.querySelectorAll('.modal')].find(m=>m.getBoundingClientRect().width>0&&m.textContent.includes('Give a chat access'));
        button(dialog,'Give access').click();
        const other=chats.getAllSessions().find(s=>s.id===${JSON.stringify(second)});
        await until(()=>other.overrides.value.nodeScope?.length===1,'second chat given access');
        await until(()=>[...document.querySelectorAll('.notice')].some(n=>n.textContent.includes('Sample second chat can read sample-app / main')),'notice');
        return JSON.stringify('given')
      })()`
      )
      await capture(`panel-notice-${form}`)

      // Node access has one home; ordinary tool settings contain no node switches.
      evalAsync(
        `(async()=>{${prelude}
        await T.openDialog('agent-tools');
        const editor=await until(()=>visible('.abele-agent-editor .abele-tool-modes'),'tool groups');
        const headings=[...editor.querySelectorAll('.abele-fold-heading__text')].map(h=>h.textContent.trim());
        if(headings.some(name=>name==='Node'||name==='Nodes'))throw Error('Removed node tool group remains');
        await until(()=>!visible('.notice'),'grant notice dismissed');
        editor.scrollIntoView({block:'start'});
        return JSON.stringify('tools')
      })()`
      )
      await capture(`agent-tools-${form}`)
      evalAsync(
        `(async()=>{${prelude}for(const b of [...(${modalDismiss})(document, true)].reverse())b.click();await until(()=>!visible('.abele-agent-editor'),'tools closed');return JSON.stringify(true)})()`
      )
    } finally {
      try {
        evalRaw(`(async()=>{
        const T=window.__abeleTest,chats=T.ChatService.getInstance(),s=chats.getSessionByFile(${JSON.stringify(chat)});
        const saved=window.__scopeCatalogueRestore;if(saved){saved.client.listProjects=saved.projects;saved.client.repository.worktrees=saved.worktrees;delete window.__scopeCatalogueRestore}
        for(const b of [...(${modalDismiss})(document, true)].reverse())b.click();
        if(s){s.abort();await chats.closeTab(s.id)}
        for(const t of chats.getAllSessions())if(t.chatTitle.value==='Sample second chat')await chats.closeTab(t.id);
        if(app.vault.getAbstractFileByPath(${JSON.stringify(chat)}))await T.ChatStorage.getInstance().deleteChat(${JSON.stringify(chat)});
        for(const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))leaf.detach();
        if(${JSON.stringify(agentId)})T.AgentRegistry.getInstance().remove(${JSON.stringify(agentId)});
        if(${JSON.stringify(registration)})T.NodeService.getInstance().remove(${JSON.stringify(registration)});
        return true
        })()`)
      } finally {
        await evalLong(
          nodeFixtureRegistryCleanup(['Sample workstation'], [registration].filter(Boolean))
        )
      }
    }
  })
}

it('takes a refused node call through folder access to a working one, and grants from the node panel', async () => {
  await refusalToGrant('desktop')
}, 180000)

it('does the same in the phone layout', async () => {
  await withEmulatedPhone(() => refusalToGrant('phone'))
}, 240000)
