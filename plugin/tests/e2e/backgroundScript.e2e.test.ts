import type { ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { columnShot } from './helpers/columnShots'
import { enterPhone, evalLong, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { exposeToPhone } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'
import { SCRIPT_FIXTURE } from './helpers/scriptFixture'

targets('desktop', 'phone')

it('sends a script multipart upload with exact binary bytes', async () => {
  const file = Buffer.concat([Buffer.from([0, 255, 13, 10]), Buffer.from('${abele_key:sample}')])
  const prefix =
    '--sample\r\nContent-Disposition: form-data; name="file"; filename="sample.bin"\r\n\r\n'
  const suffix = '\r\n--sample--\r\n'
  const contentType = 'multipart/form-data; boundary=sample'
  const received: unknown[] = []
  const server = createServer(async (req, res) => {
    // The phone tunnel probes its port before the script runs.
    if (req.url !== '/upload') return res.writeHead(204).end()
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    received.push([req.method, req.headers['content-type'], Buffer.concat(chunks)])
    res.end('received')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let port = (server.address() as AddressInfo).port
  let unexpose: (() => Promise<void>) | undefined
  try {
    if (onPhone()) {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server, excluded)
        return port
      })
    }
    const source = `// @name Sample multipart upload
      const file = app.vault.getAbstractFileByPath("SampleMultipartFixture/sample.bin");
      const bytes = await app.vault.readBinary(file);
      const body = await new Blob([${JSON.stringify(prefix)}, bytes, ${JSON.stringify(suffix)}]).arrayBuffer();
      const response = await ctx.fetch("http://127.0.0.1:${port}/upload", {
        method: "POST", headers: { "Content-Type": ${JSON.stringify(contentType)} }, body
      });
      return response.text;`
    expect(
      await evalLong(
        `(async () => {
      ${SCRIPT_FIXTURE}
      const snapshot = await saveScriptFixture();
      const folder = 'SampleMultipartFixture', path = folder + '/sample-upload.js';
      let directory, script, binary;
      try {
        directory = await app.vault.createFolder(folder);
        const source = ${JSON.stringify(source)};
        script = await app.vault.create(path, source);
        binary = await app.vault.createBinary(folder + '/sample.bin', new Uint8Array(${JSON.stringify([...file])}).buffer);
        await enableScriptFixture(folder);
        await approveScriptFixture(path, source);
        const result = await window.__abeleTest.ScriptService.getInstance().executeForAgent(path, {});
        return result.kind === 'done' && result.output === 'received';
      } finally {
        try {
          if (binary) await app.vault.delete(binary);
          if (script) await app.vault.delete(script);
          if (directory && !directory.children.length) await app.vault.delete(directory, true);
        } finally { await restoreScriptFixture(snapshot); }
      }
    })()`,
        60_000
      )
    ).toBe('true')
    expect(received).toEqual([
      ['POST', contentType, Buffer.concat([Buffer.from(prefix), file, Buffer.from(suffix)])],
    ])
  } finally {
    try {
      await unexpose?.()
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}, 90_000)

async function exercise(layout: string) {
  let shipmentResponse: ServerResponse | undefined
  const server = createServer((request, response) => {
    if (request.url !== '/shipments') {
      response.writeHead(204).end()
      return
    }
    response.writeHead(200, {
      'Content-Type': 'text/plain',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
    })
    response.write('shipment ready\n')
    shipmentResponse = response
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let port = (server.address() as AddressInfo).port
  const shots = shotDir('abele-background-script')
  let restarting: { path: string; task: string; files: string[]; enabled: boolean } | undefined
  let unexpose: (() => Promise<void>) | undefined
  try {
    if (onPhone()) {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server, excluded)
        return port
      })
    }
    const address = `http://127.0.0.1:${port}/shipments`
    const shipment = `// @name Shipment report\nawait ctx.fetch(${JSON.stringify(address)}, { onChunk: (line) => ctx.log(line) })`
    expect(
      await evalLong(
        `(async () => {
      const api=window.__abeleTest, chats=api.ChatService.getInstance();
      const config=api.AbeleConfig.getInstance();
      const enabled=config.ai.enabled;
      const session=chats.getSession(chats.createTab());
      const cleanup=async()=>{config.ai.enabled=enabled; await chats.deleteChat(session.id)};
      window.__sampleScriptCleanup=cleanup;
      config.ai.enabled=true;
      let wakes=0;
      session.runAgentLoop=async(unattended,started)=>{if(!unattended)throw Error('Background wake must be unattended');await started?.();wakes++};
      session.afterTurn=async()=>{};
      session.checkAnswer=async()=>{};
      session.resolveModel=()=>({id:'fake',name:'Fake',baseUrl:'https://example.invalid/v1',apiKey:'none'});
      await session.addUserNote('Sample script conversation');
      await session.saveForRelease();
      await chats.revealSidebar({focus:false});
      session.permissionMode.value='allow-all';
      session.toolModes.value={...session.toolModes.value,fetch:'auto',manage_background_tasks:'auto'};
      session.inheritToolSections(['web','delegation']);
      const service=api.ScriptService.getInstance();
      const oldFolder=config.ai.scriptsFolder;
      const oldScriptsEnabled=config.ai.scriptsEnabled;
      const folder=oldFolder || 'SampleScripts';
      if(${onPhone()}) config.ai.scriptsEnabled=true;
      config.ai.scriptsFolder=folder;
      if(!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
      const scripts={
        shipment: ${JSON.stringify(shipment)},
        watch: "// @name Wait for shipments\\nawait new Promise(resolve=>{ const timer=setTimeout(resolve,60000); ctx.signal.addEventListener('abort',()=>{clearTimeout(timer);resolve()},{once:true}) })",
        failure: '// @name Validate inventory\\nthrow Error("sample validation failed")',
      };
      for(const name of ['First stage','Second stage','Third stage'])
        scripts[name]='// @name '+name+'\\nreturn "stage complete";';
      const files=[];
      window.__sampleScriptCleanup=async()=>{
        await cleanup();
        for(const file of files) await app.vault.delete(file);
        config.ai.scriptsFolder=oldFolder;
        if(${onPhone()}) config.ai.scriptsEnabled=oldScriptsEnabled;
        await service.refreshForReview();
      };
      for(const [key,source] of Object.entries(scripts)) {
        const file=await app.vault.create(folder+'/sample-background-'+key+'.js',source);
        files.push(file);
      }
      await service.refreshForReview();
      if(${onPhone()}) {
        const deadline=Date.now()+10000;
        const indexed=()=>files.every(file=>service.getAll().some(script=>script.path===file.path));
        while(!indexed() && Date.now()<deadline) {
          await new Promise(resolve=>setTimeout(resolve,100));
          await service.refreshForReview();
        }
      }
      for(const script of service.getAll()) if(files.some(file=>file.path===script.path)) service.confirm(script);
      session.inheritToolSections(['web','delegation','scripts']);
      const modes={...session.toolModes.value};
      for(const name of ['script_shipment-report','script_wait-for-shipments','script_validate-inventory','script_first-stage','script_second-stage','script_third-stage']) modes[name]='auto';
      session.toolModes.value=modes;
      const until=async(probe,ms=20000)=>{
        const deadline=Date.now()+ms;
        do { const value=await probe(); if(value) return value; await new Promise(resolve=>setTimeout(resolve,100)); } while(Date.now()<deadline);
        throw Error('Sample script condition timed out');
      };
      const scriptDiagnostics=()=>JSON.stringify({
        scriptsEnabled:config.ai.scriptsEnabled,
        previousScriptsEnabled:oldScriptsEnabled,
        folder:config.ai.scriptsFolder,
        scripts:service.getAll().map(script=>({
          name:script.meta.name,path:script.path,trust:service.verdict(script),hashed:!!script.hash,
        })),
        openSections:session.openToolSections(),
      });
      const invoke=async(name,input)=>{
        const tool=session.getTools().find(candidate=>candidate.name===name);
        if(!tool) throw Error('Missing tool '+name+' '+scriptDiagnostics());
        return JSON.parse((await tool.execute(crypto.randomUUID(),input,undefined,{session})).content[0].text);
      };
      const start=(name)=>invoke(name,{_background:{wake:'output'}});
      const shipment=await start('script_shipment-report');
      await until(()=>wakes===1).catch(async()=>{
        const tasks=await invoke('manage_background_tasks',{action:'list'});
        const output=await invoke('manage_background_tasks',{action:'read',task_id:shipment.task_id,after:0});
        const run=api.ScriptRuns.getInstance().find(shipment.run_id);
        throw Error('Missing shipment output wake: '+JSON.stringify({wakes,tasks,output,run}));
      });
      const output=await invoke('manage_background_tasks',{action:'read',task_id:shipment.task_id});
      if(output.record?.text!=='shipment ready') throw Error('Script output was missing');
      const root=await until(()=>{
        const doc=app.workspace.containerEl.ownerDocument;
        const leaf=app.workspace.getLeavesOfType('abele-ai-sidebar-view').find(row=>row.view.containerEl.getBoundingClientRect().width);
        return leaf?.view.containerEl.querySelector('.abele-file-trigger-indicator .clickable-icon') ??
          doc.querySelector('.abele-file-trigger-indicator .clickable-icon');
      });
      root.click();
      const modal=()=>root.ownerDocument.querySelector('.abele-file-trigger-modal') ??
        (typeof activeDocument === 'undefined' ? root.ownerDocument : activeDocument).querySelector('.abele-file-trigger-modal') ??
        app.workspace.containerEl.ownerDocument.querySelector('.abele-file-trigger-modal');
      const taskRow=(name)=>[...(modal()?.querySelectorAll('.setting-item') ?? [])]
          .find(item=>item.querySelector('.setting-item-name')?.textContent.trim()===name);
      const visibleRow=(name)=>{
        const row=taskRow(name);
        const viewport=row?.ownerDocument.defaultView;
        const box=row?.getBoundingClientRect();
        const meta=row?.querySelector('.abele-background-meta');
        return box?.height && box.top>=0 && box.bottom<=viewport.innerHeight+1 &&
          (!meta || meta.scrollWidth<=meta.clientWidth+1);
      };
      const settleSheet=()=>new Promise(resolve=>setTimeout(resolve,400));
      await until(()=>modal()?.textContent.includes('Running')).catch(async()=>{
        throw Error('Missing running script row: '+JSON.stringify({modal:modal()?.textContent,tasks:await invoke('manage_background_tasks',{action:'list'})}));
      });
      if(${layout !== 'desktop'}) {
        await until(()=>{
          const sheet=modal();
          const viewport=sheet?.ownerDocument.defaultView;
          const stop=sheet?.querySelector('[aria-label="Stop this task"]')?.getBoundingClientRect();
          return sheet?.classList.contains('mod-lg') && stop?.width && stop.height &&
            stop.left>=0 && stop.right<=viewport.innerWidth+1 &&
            stop.top>=0 && stop.bottom<=viewport.innerHeight+1;
        },3000).catch(()=>{throw Error('Script Stop is outside the visible phone sheet')});
      }
      let waiting;
      window.__sampleScriptWait=async()=>{
        session.automaticTurn=false;
        waiting=await start('script_wait-for-shipments');
        await until(()=>modal()?.textContent.includes('Waiting for script output') &&
          visibleRow('Wait for shipments') && visibleRow('Shipment report'));
        await settleSheet();
        return true;
      };
      window.__sampleScriptFinish=async()=>{
        await until(()=>session.allChatMessages.some(message=>
          message.sessionMark?.text==='Shipment report · Finished' &&
          message.sessionMark.taskWake?.started),30000);
        const history=await until(()=>modal()?.querySelector('[aria-label="Finished (1)"]'));
        history.click();
        await until(()=>visibleRow('Shipment report'));
        const report=taskRow('Shipment report');
        const output=report.querySelector('[aria-label="Show output"]');
        output.click();
        await until(()=>report.querySelector('pre')?.textContent.includes('report finished'));
        await settleSheet();
        return true;
      };
      window.__sampleScriptFail=async()=>{
        taskRow('Shipment report').querySelector('[aria-label="Show output"]').click();
        session.automaticTurn=false;
        await start('script_validate-inventory');
        await until(()=>modal()?.textContent.includes('Script failed') && visibleRow('Validate inventory'));
        await settleSheet();
        return true;
      };
      window.__sampleScriptStop=async()=>{
        api.ScriptRuns.getInstance().stop(waiting.run_id);
        await until(async()=> (await invoke('manage_background_tasks',{action:'list'})).some(
          task=>task.task_id===waiting.task_id&&task.state==='finished'));
        await until(()=>modal()?.textContent.includes('Stopped'));
        return true;
      };
      window.__sampleScriptChain=async()=>{
        await until(()=>!session.isBusy && !session.isMidTurn);
        const stages=['script_first-stage','script_second-stage','script_third-stage'];
        const tasks=[];
        let turns=0;
        session.runAgentLoop=async(unattended,started)=>{
          if(!unattended || !session.isAutomaticTurn) throw Error('Expected an automatic stage');
          await started?.();
          const notices=session.allChatMessages.filter(message=>message.sessionMark?.taskWake);
          if(!/^(First|Second|Third) stage · /.test(notices.at(-1)?.sessionMark?.text ?? '')) return;
          const stage=stages[++turns];
          if(!stage) throw Error('Unexpected wake after Stop');
          tasks.push(await invoke(stage,{_background:{wake:'completion'}}));
          if(turns===2) {
            session.isStreaming.value=true;
            session.abort();
            session.isStreaming.value=false;
          }
        };
        tasks.push(await invoke(stages[0],{_background:{wake:'completion'}}));
        await until(async()=>{
          const rows=await invoke('manage_background_tasks',{action:'list'});
          return tasks.length===3 && tasks.every(task=>rows.some(
            row=>row.task_id===task.task_id && row.state==='finished'));
        });
        await new Promise(resolve=>setTimeout(resolve,2200));
        if(turns!==2) throw Error('Expected two automatic turns before Stop, got '+turns);
        return true;
      };
      window.__sampleScriptRestart=async()=>{
        config.ai.enabled=false;
        session.automaticTurn=false;
        const again=await start('script_wait-for-shipments');
        await until(()=>api.ScriptRuns.getInstance().find(again.run_id)?.status==='running');
        await session.saveForRelease();
        return JSON.stringify({path:session.currentChatFile.value.path,task:again.task_id,files:files.map(file=>file.path),enabled});
      };
      return true;
    })()`,
        90_000
      )
    ).toBe('true')
    columnShot(`${shots}/${layout}-script-running.png`)
    expect(await evalLong('window.__sampleScriptWait()', 40000)).toBe('true')
    columnShot(`${shots}/${layout}-script-waiting.png`)
    shipmentResponse?.end('report finished\n')
    expect(await evalLong('window.__sampleScriptFinish()', 40000)).toBe('true')
    columnShot(`${shots}/${layout}-script-finished.png`)
    expect(await evalLong('window.__sampleScriptFail()', 40000)).toBe('true')
    columnShot(`${shots}/${layout}-script-failed.png`)
    expect(await evalLong('window.__sampleScriptStop()', 30000)).toBe('true')
    expect(await evalLong('window.__sampleScriptChain()', 40000)).toBe('true')
    if (layout === 'desktop') {
      restarting = JSON.parse(await evalLong('window.__sampleScriptRestart()', 30000))
      await reloadApp()
      expect(
        await evalLong(
          `(async()=>{
        const fixture=${JSON.stringify(restarting)};
        const api=window.__abeleTest,chats=api.ChatService.getInstance();
        const file=app.vault.getAbstractFileByPath(fixture.path);
        await chats.openChatFile(file);
        const session=chats.getSessionByFile(fixture.path);
        session.toolModes.value={...session.toolModes.value,fetch:'auto','script_wait-for-shipments':'auto'};
        session.inheritToolSections(['web','scripts']);
        const manage=session.getTools().find(tool=>tool.name==='manage_background_tasks');
        for(let attempt=0;attempt<100;attempt++){
          const result=await manage.execute(crypto.randomUUID(),{action:'read',task_id:fixture.task,after:0},undefined,{session});
          const row=JSON.parse(result.content[0].text).record;
          if(row?.kind==='gap' && row.text.includes('restart'))
            return api.ScriptRuns.getInstance().find(fixture.task)===undefined;
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        return false;
      })()`,
          30000
        )
      ).toBe('true')
    }
  } finally {
    await evalLong('window.__sampleScriptCleanup?.()').catch(() => undefined)
    if (restarting)
      await evalLong(`(async()=>{
      const fixture=${JSON.stringify(restarting)},api=window.__abeleTest;
      const chats=api.ChatService.getInstance();
      const session=chats.getSessionByFile(fixture.path);
      if(session) await chats.deleteChat(session.id);
      for(const path of fixture.files){
        const file=app.vault.getAbstractFileByPath(path);
        if(file) await app.vault.delete(file);
      }
      api.AbeleConfig.getInstance().ai.enabled=fixture.enabled;
    })()`).catch(() => undefined)
    await unexpose?.().catch(() => undefined)
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

it(
  'delivers background script output before completion',
  () => exercise(onPhone() ? 'phone' : 'desktop'),
  240_000
)

if (!onPhone())
  it('shows script task states on a 390 by 844 phone', async () => {
    await enterPhone(390, 844)
    try {
      await exercise('phone-emulated')
    } finally {
      await reloadApp('app.emulateMobile(false)')
    }
  }, 300_000)
