import { expect, it } from 'vitest'
import { enterPhone, evalLong, reloadApp } from './helpers/obsidianCli'
import { startPairedNode } from './helpers/pairedNode'
import { onPhone, targets } from './helpers/target'
import { columnShot } from './helpers/columnShots'
import { shotDir } from './helpers/shots'
import { modalMotion } from './helpers/modalMotion'

targets('desktop', 'phone')

async function runBackgroundScenario(layout: string) {
  const node = await startPairedNode({ allowBypass: true })
  const shots = shotDir('abele-background-commands')
  let reloading: { path: string; task: string; enabled: boolean; watch?: string } | undefined
  try {
    expect(
      await evalLong(
        `(async () => {
      ${modalMotion}
      const api = window.__abeleTest, chats = api.ChatService.getInstance();
      const config = api.AbeleConfig.getInstance();
      window.__sampleBackgroundAiEnabled = config.ai.enabled;
      config.ai.enabled = true;
      const session = chats.getSession(chats.createTab());
      window.__sampleBackgroundSession = session.id;
      let wakes = 0;
      session.runAgentLoop = async (unattended, started) => { if (!unattended) throw Error('Background wake must be unattended'); await started?.(); wakes++ };
      session.afterTurn = async () => {};
      session.checkAnswer = async () => {};
      session.resolveModel = () => ({ id: 'fake', name: 'Fake', baseUrl: 'https://example.invalid/v1', apiKey: 'none' });
      await session.addUserNote('Sample background command');
      await session.saveForRelease();
      await chats.revealSidebar({focus:false});
      const connection = api.NodeService.getInstance().connection(${JSON.stringify(node.registration)});
      const client = connection.client;
      const project = (await client.listProjects())[0];
      const tree = (await client.repository.worktrees({ project_id: project.project_id, limit: 256 })).entries[0];
      const target = { kind:'worktree', worktree_id:tree.worktree_id };
      await client.nodePath.execution({project_id:project.project_id,target,enabled:true});
      await api.giveNodeChatAccess(session,{kind:'target',node_id:${JSON.stringify(node.node)},project_id:project.project_id,target,access:'run'});
      session.permissionMode.value = 'allow-all';
      const run = session.getTools().find(tool => tool.name === 'node_command_run');
      const manage = session.getTools().find(tool => tool.name === 'manage_background_tasks');
      const args = { node:${JSON.stringify(node.registration)}, worktree_id:tree.worktree_id, justification:'Проверить подготовку отчёта' };
      const invoke = async (tool, input) => JSON.parse((await tool.execute(crypto.randomUUID(), input, undefined, {session})).content[0].text);
      const until = async (probe) => {
        for(let i=0;i<200;i++){
          const value=await probe();
          if(value) return value;
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        throw Error('Sample background condition timed out');
      };
      const docs=()=>[...new Set([
        app.workspace.containerEl.ownerDocument,
        ...app.workspace.getLeavesOfType('abele-ai-sidebar-view').map(leaf=>leaf.view.containerEl.ownerDocument),
        typeof activeDocument==='undefined' ? document : activeDocument,
      ])];
      const all=(selector)=>docs().flatMap(doc=>[...doc.querySelectorAll(selector)]);
      const one=(selector)=>all(selector).find(el=>el.getClientRects().length);
      const indicator=()=>one('.abele-file-trigger-indicator .clickable-icon');
      const reportOutput=()=>all('.abele-file-trigger-modal .setting-item')
        .find(row=>row.querySelector('.setting-item-name')?.textContent.trim()==='Validate the generated report')
        ?.querySelector('[aria-label="Show output"]');
      window.__sampleBackgroundStart = async () => {
      const running = await invoke(run, {
        ...args,
        operation_id:crypto.randomUUID(),
        argv:['node','-e',"setTimeout(()=>console.log('sample-ready'),500);setTimeout(()=>console.log('sample-ready-a'),10500);setTimeout(()=>console.log('sample-ready-b'),10600);setTimeout(()=>console.log('sample-ready-c'),10700);setTimeout(()=>{},16500)"],
        background:{wake:'output',contains:'sample-ready'},
      });
      if (!running.task_id) throw Error('Background command returned no task ID');
      window.__sampleBackgroundProof = async () => {
      await until(()=>wakes===1);
      const line=await invoke(manage,{action:'read',task_id:running.task_id});
      if(line.record?.text!=='sample-ready') throw Error('Matching line is missing');
      const pending=session.pendingToolCalls.value;
      session.pendingToolCalls.value=[{id:'sample-pending',name:'edit',arguments:{}}];
      let next=line;
      const queued=[];
      for(let index=0;index<3;index++) {
        const after=next.through;
        next=await until(async()=>{
          const page=await invoke(manage,{action:'read',task_id:running.task_id,after});
          return page.record ? page : null;
        });
        queued.push(next.record.text);
      }
      if(wakes!==1 || queued.join(',')!=='sample-ready-a,sample-ready-b,sample-ready-c')
        throw Error('Pending approval did not preserve ordered output');
      session.pendingToolCalls.value=pending;
      await until(()=>wakes===2);
      await until(()=>wakes===3);
      const exit=await invoke(manage,{action:'read',task_id:running.task_id,after:next.through});
      if(exit.record?.code!==0) throw Error('Exit is missing');
      session.automaticTurn=false;
      const stopped=await invoke(run,{
        ...args,justification:'Keep the preview service running',operation_id:crypto.randomUUID(),argv:['node','-e','setTimeout(()=>{},60000)'],background:{},
      });
      if(!one('.abele-file-trigger-modal')) (await until(indicator)).click();
      await until(()=>one('.abele-file-trigger-modal [aria-label="Stop this task"]'));
      const history=await until(()=>one('.abele-file-trigger-modal [aria-label="Finished (1)"]'));
      history.click();
      window.__sampleBackgroundShowDividers = async () => {
        const close=await until(()=>[...(one('.abele-file-trigger-modal')
          ?.closest('.modal-container')?.querySelectorAll('.modal-header-button, .modal-close-button') ?? [])]
          .find(button=>button.getBoundingClientRect().width));
        close.click();
        await until(()=>!one('.abele-file-trigger-modal'));
        const labels=()=>[...all('.abele-session-mark__text')]
          .filter(label=>label.getClientRects().length)
          .map(label=>label.textContent.trim());
        await until(()=>{
          const visible=labels();
          return visible.includes(args.justification+' · New lines: 1') &&
            visible.includes(args.justification+' · New lines: 3') &&
            visible.includes(args.justification+' · Finished');
        });
        return true;
      };
      window.__sampleBackgroundStop = async () => {
        (await until(indicator)).click();
        await until(()=>one('.abele-file-trigger-modal [aria-label="Stop this task"]'));
        one('.abele-file-trigger-modal [aria-label="Stop this task"]').click();
        await until(async()=> (await invoke(manage,{action:'list'})).some(task=>task.task_id===stopped.task_id&&task.state==='finished'));
        await until(()=>one('.abele-file-trigger-modal')?.textContent.includes('Stopped'));
        if (wakes!==3) throw Error('Stopping caused an automatic turn');
        return true;
      };
      window.__sampleBackgroundExtra = async () => {
        session.automaticTurn=false;
        const task=await invoke(run,{
          ...args,operation_id:crypto.randomUUID(),
          justification:'Validate the generated report',argv:['node','-e',"console.error('sample output '.repeat(500)); process.exitCode=3",'--','sample-long-command-'.repeat(16)],
          background:{},
        });
        await until(async()=> (await invoke(manage,{action:'list'})).some(row=>row.task_id===task.task_id&&row.exit_code===3));
        const call = crypto.randomUUID();
        const read = {action:'read',task_id:task.task_id,after:0};
        session.handleAgentEvent({type:'tool_start',toolCallId:call,toolName:manage.name,args:read});
        const result = await manage.execute(call,read,undefined,{session});
        session.handleAgentEvent({type:'tool_end',toolCallId:call,toolName:manage.name,result,isError:false});
        if (!result.content[0].text.includes('sample output '.repeat(8))) throw Error('The tool did not read command output');
        await session.saveForRelease();
        if ((await app.vault.read(session.currentChatFile.value)).includes('sample output '.repeat(8)))
          throw Error('Background output entered the saved chat');
        await until(()=>one('.abele-file-trigger-modal')?.textContent.includes('Failed, code 3'));
        return true;
      };
      window.__sampleBackgroundShowOutput = async () => {
        const output=await until(reportOutput);
        output.click();
        await until(()=>one('.abele-background-output')?.textContent.includes('sample output'));
        return true;
      };
      window.__sampleBackgroundFileWatch = async () => {
        (await until(reportOutput)).click();
        (await until(()=>one('.abele-file-trigger-modal [aria-label="Finished (3)"]'))).click();
        const file=await app.vault.create('sample-background-watch-'+crypto.randomUUID()+'.md','Sample watch');
        window.__sampleBackgroundWatch=file.path;
        session.scopeResolver.addFile(file.path);
        session.toolModes.value={...session.toolModes.value,set_file_trigger:'auto',manage_file_triggers:'auto'};
        session.inheritToolSections(['delegation']);
        const tool=session.getTools().find(tool=>tool.name==='set_file_trigger');
        await invoke(tool,{paths:[file.path]});
        const watch=await until(()=>[...all('.abele-file-trigger-paths')]
          .find(row=>row.textContent.includes(file.path)));
        watch.scrollIntoView({block:'nearest'});
        await until(()=>{
          const box=watch.getBoundingClientRect();
          return box.height>0 && box.top>=0 && box.bottom<=watch.ownerDocument.defaultView.innerHeight+1;
        });
        return true;
      };
      window.__sampleBackgroundOffline = async () => {
        session.automaticTurn=false;
        const task=await invoke(run,{
          ...args,operation_id:crypto.randomUUID(),argv:['node','-e','setTimeout(()=>{},60000)'],background:{},
        });
        await until(async()=> (await invoke(manage,{action:'list'})).some(row=>row.task_id===task.task_id&&row.state==='running'));
        window.__sampleBackgroundWaitOffline = async () => {
          await until(async()=> (await invoke(manage,{action:'list'})).some(row=>row.task_id===task.task_id&&row.state==='waiting_for_node'));
          await until(()=>one('.abele-file-trigger-modal')?.textContent.includes('Waiting for the node'));
          return true;
        };
        window.__sampleBackgroundStopOffline = async () => {
          [...all('.abele-file-trigger-modal [aria-label="Stop this task"]')].at(-1).click();
          await until(async()=> (await invoke(manage,{action:'list'})).some(row=>row.task_id===task.task_id&&row.state==='stopping'));
          return true;
        };
        window.__sampleBackgroundOfflineSettled = async () => {
          await until(async()=> (await invoke(manage,{action:'list'})).some(row=>row.task_id===task.task_id&&row.state==='finished'));
          return true;
        };
        return true;
      };
      window.__sampleBackgroundReload = async () => {
        config.ai.enabled=false;
        await config.saveSettings();
        session.automaticTurn=false;
        const task=await invoke(run,{
          ...args,operation_id:crypto.randomUUID(),
          argv:['node','-e',"console.log('sample-once');setTimeout(()=>console.log('sample-later'),5000);setTimeout(()=>{},5500)"],
          background:{},
        });
        await until(async()=> (await invoke(manage,{action:'read',task_id:task.task_id,after:0})).record?.text==='sample-once');
        await session.saveForRelease();
        return JSON.stringify({path:session.currentChatFile.value.path,task:task.task_id,enabled:window.__sampleBackgroundAiEnabled,watch:window.__sampleBackgroundWatch});
      };
      return true;
      };
      (await until(indicator)).click();
      await until(()=>one('.abele-file-trigger-modal [aria-label="Stop this task"]'));
      await until(()=>one('.abele-file-trigger-modal')?.textContent.includes('Running'));
      if(${layout !== 'desktop'}) {
        const modal=one('.abele-file-trigger-modal');
        if(!modal.classList.contains('mod-lg')) throw Error('Background dialog is not a tall sheet');
        await modalReady(modal);
        const stop=modal.querySelector('[aria-label="Stop this task"]').getBoundingClientRect();
        if(stop.left<0||stop.top<0||stop.right>modal.ownerDocument.defaultView.innerWidth+1||stop.bottom>modal.ownerDocument.defaultView.innerHeight+1)
          throw Error('Stop is outside the visible phone viewport');
      }
      return true;
      };
      return true;
    })()`,
        90000
      )
    ).toBe('true')
    columnShot(`${shots}/${layout}-no-tasks.png`)
    expect(await evalLong('window.__sampleBackgroundStart()', 30000)).toBe('true')
    columnShot(`${shots}/${layout}-one-running.png`)
    expect(await evalLong('window.__sampleBackgroundProof()', 90000)).toBe('true')
    columnShot(`${shots}/${layout}-several.png`)
    expect(await evalLong('window.__sampleBackgroundShowDividers()', 30000)).toBe('true')
    columnShot(`${shots}/${layout}-wake-dividers.png`)
    expect(await evalLong('window.__sampleBackgroundStop()', 30000)).toBe('true')
    columnShot(`${shots}/${layout}-stopped.png`)
    const failureCaseStarted = performance.now()
    const trafficBeforeFailureCase = { ...node.traffic }
    try {
      expect(await evalLong('window.__sampleBackgroundExtra()', 30000)).toBe('true')
    } finally {
      console.info('Background command failure case', {
        elapsedMs: Math.round(performance.now() - failureCaseStarted),
        up: node.traffic.up - trafficBeforeFailureCase.up,
        down: node.traffic.down - trafficBeforeFailureCase.down,
      })
    }
    columnShot(`${shots}/${layout}-failed.png`)
    expect(await evalLong('window.__sampleBackgroundShowOutput()')).toBe('true')
    columnShot(`${shots}/${layout}-long-output.png`)
    expect(await evalLong('window.__sampleBackgroundOffline()', 30000)).toBe('true')
    expect(await evalLong('window.__sampleBackgroundFileWatch()')).toBe('true')
    columnShot(`${shots}/${layout}-with-file-watch.png`)
    node.disconnect()
    try {
      expect(await evalLong('window.__sampleBackgroundWaitOffline()', 30000)).toBe('true')
      columnShot(`${shots}/${layout}-waiting.png`)
      expect(await evalLong('window.__sampleBackgroundStopOffline()', 30000)).toBe('true')
    } finally {
      node.reconnect()
    }
    expect(await evalLong('window.__sampleBackgroundOfflineSettled()', 30000)).toBe('true')
    reloading = JSON.parse(await evalLong('window.__sampleBackgroundReload()', 30000))
    await reloadApp()
    await node.restoreTransport()
    const result = await evalLong(
      `(async()=>{
      const api=window.__abeleTest,chats=api.ChatService.getInstance(),config=api.AbeleConfig.getInstance();
      const saved=${JSON.stringify(reloading)};
      const file=app.vault.getAbstractFileByPath(saved.path);
      if(!file) throw Error('Saved background chat is missing');
      await chats.openChatFile(file);
      const session=chats.getSessionByFile(saved.path);
      window.__sampleBackgroundSession=session.id;
      let wakes=0;
      session.runAgentLoop=async(unattended,started)=>{if(!unattended)throw Error('Background wake must be unattended');await started?.();wakes++};
      session.afterTurn=async()=>{};
      session.checkAnswer=async()=>{};
      session.resolveModel=()=>({id:'fake',name:'Fake',baseUrl:'https://example.invalid/v1',apiKey:'none'});
      config.ai.enabled=true;
      for(let index=0;index<200 && wakes===0;index++) await new Promise(resolve=>setTimeout(resolve,100));
      const manage=session.getTools().find(tool=>tool.name==='manage_background_tasks');
      const read=async after=>JSON.parse((await manage.execute(crypto.randomUUID(),{action:'read',task_id:saved.task,after},undefined,{session})).content[0].text);
      const first=await read(0),second=await read(first.through),exit=await read(second.through);
      const trailing=await read(exit.through);
      return JSON.stringify({wakes,first:first.record?.text,second:second.record?.text,exit:exit.record?.code,extra:Boolean(trailing.record)});
    })()`,
      60000
    )
    expect(JSON.parse(result)).toEqual({
      wakes: 1,
      first: 'sample-once',
      second: 'sample-later',
      exit: 0,
      extra: false,
    })
  } finally {
    await evalLong(`(async()=>{
      const chats=window.__abeleTest.ChatService.getInstance();
      const watched=window.__sampleBackgroundWatch ?? ${JSON.stringify(reloading?.watch)};
      const watch=watched && app.vault.getAbstractFileByPath(watched);
      if(watch) await app.vault.delete(watch);
      if(window.__sampleBackgroundSession) await chats.deleteChat(window.__sampleBackgroundSession);
      const enabled=${JSON.stringify(reloading?.enabled)} ?? window.__sampleBackgroundAiEnabled;
      if(typeof enabled === 'boolean') {
        const config=window.__abeleTest.AbeleConfig.getInstance();
        config.ai.enabled=enabled;
        await config.saveSettings();
      }
      delete window.__sampleBackgroundAiEnabled;
      delete window.__sampleBackgroundSession;
      delete window.__sampleBackgroundStart;
      delete window.__sampleBackgroundProof;
      delete window.__sampleBackgroundWatch;
      delete window.__sampleBackgroundExtra;
      delete window.__sampleBackgroundShowOutput;
      delete window.__sampleBackgroundFileWatch;
      delete window.__sampleBackgroundOffline;
      delete window.__sampleBackgroundWaitOffline;
      delete window.__sampleBackgroundStopOffline;
      delete window.__sampleBackgroundOfflineSettled;
      delete window.__sampleBackgroundShowDividers;
      delete window.__sampleBackgroundStop;
      delete window.__sampleBackgroundReload;
    })()`).catch(() => undefined)
    await node.close()
  }
}

it(
  'wakes a saved chat from real command output and exit, and stops a second command',
  () => runBackgroundScenario(onPhone() ? 'phone' : 'desktop'),
  240000
)

if (!onPhone()) {
  it('keeps background controls within the emulated phone dialog', async () => {
    await enterPhone(390, 844)
    try {
      await runBackgroundScenario('phone-emulated')
    } finally {
      await reloadApp('app.emulateMobile(false)')
    }
  }, 300000)
}
