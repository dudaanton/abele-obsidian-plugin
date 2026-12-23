import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { columnShot } from './helpers/columnShots'
import { enterPhone, evalLong, reloadApp } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { onPhone, targets } from './helpers/target'
import { exposeToPhone } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'

targets('desktop', 'phone')

async function exercise(layout: string) {
  let closed = false
  const server = createServer((request, response) => {
    if (request.url === '/stream') {
      const first = setTimeout(() => {
        response.writeHead(200, {
          'Content-Type': 'application/x-ndjson',
          'Access-Control-Allow-Origin': '*',
        })
        response.write('{"message":"ready"}\n')
      }, 31_000)
      const later = setTimeout(() => response.write('{"message":"later"}\n'), 61_000)
      response.on('close', () => {
        closed = true
        clearTimeout(first)
        clearTimeout(later)
      })
    } else {
      response.writeHead(request.url === '/events?channel=shipments' ? 503 : 404, {
        'Access-Control-Allow-Origin': '*',
        'Retry-After': '60',
      })
      response.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let port = (server.address() as AddressInfo).port
  const shots = shotDir('abele-background-http')
  let unexpose: (() => Promise<void>) | undefined
  try {
    if (onPhone()) {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server, excluded)
        return port
      })
    }
    const url = `http://127.0.0.1:${port}`
    expect(
      await evalLong(
        `(async () => {
      const api=window.__abeleTest, chats=api.ChatService.getInstance();
      const config=api.AbeleConfig.getInstance();
      const enabled=config.ai.enabled;
      const session=chats.getSession(chats.createTab());
      const cleanup=async()=>{config.ai.enabled=enabled; await chats.deleteChat(session.id)};
      window.__sampleHttpCleanup=cleanup;
      config.ai.enabled=true;
      let wakes=0;
      session.runAgentLoop=async(unattended,started)=>{if(!unattended)throw Error('Background wake must be unattended');await started?.();wakes++};
      session.afterTurn=async()=>{};
      session.checkAnswer=async()=>{};
      session.resolveModel=()=>({id:'fake',name:'Fake',baseUrl:'https://example.invalid/v1',apiKey:'none'});
      await session.addUserNote('Sample HTTP conversation');
      await session.saveForRelease();
      await chats.revealSidebar({focus:false});
      session.permissionMode.value='allow-all';
      session.toolModes.value={...session.toolModes.value,fetch:'auto',manage_background_tasks:'auto'};
      session.inheritToolSections(['web','delegation']);
      const fetchTool=session.getTools().find(tool=>tool.name==='fetch');
      const manage=session.getTools().find(tool=>tool.name==='manage_background_tasks');
      const invoke=async(tool,input)=>JSON.parse((await tool.execute(crypto.randomUUID(),input,undefined,{session})).content[0].text);
      const until=async(probe,ms=20000)=>{
        const deadline=Date.now()+ms;
        do {
          const value=await probe();
          if(value) return value;
          await new Promise(resolve=>setTimeout(resolve,100));
        } while(Date.now()<deadline);
        throw Error('Sample HTTP condition timed out');
      };
      const start=async(path,background)=>{const args={url:${JSON.stringify(url)}+path,background:{purpose:path==='/stream'?'Read warehouse updates':path==='/events?channel=shipments'?'Wait for shipment events':'Check the daily inventory report',...background}}; const id=crypto.randomUUID(); session.handleAgentEvent({type:'tool_start',toolCallId:id,toolName:'fetch',args}); return JSON.parse((await fetchTool.execute(id,args,undefined,{session})).content[0].text)};
      const stream=await start('/stream',{format:'ndjson',wake:'output',contains:'ready'});
      const first=await until(async()=>{
        const page=await invoke(manage,{action:'read',task_id:stream.task_id,after:0});
        return page.record?.text.includes('ready') ? page : null;
      },45000);
      await until(()=>wakes===1);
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
      await until(()=>modal()?.textContent.includes('Running'));
      if(${layout !== 'desktop'}) {
        await until(()=>{
          const sheet=modal();
          const viewport=sheet?.ownerDocument.defaultView;
          const stop=sheet?.querySelector('[aria-label="Stop this task"]')?.getBoundingClientRect();
          return sheet?.classList.contains('mod-lg') && stop?.width && stop.height &&
            stop.left>=0 && stop.right<=viewport.innerWidth+1 &&
            stop.top>=0 && stop.bottom<=viewport.innerHeight+1;
        },3000).catch(()=>{throw Error('HTTP Stop is outside the visible phone sheet')});
      }
      window.__sampleHttpWait=async()=>{
        const second=await until(async()=>{
          const page=await invoke(manage,{action:'read',task_id:stream.task_id,after:first.through});
          return page.record?.text.includes('later') ? page : null;
        },45000);
        if(second.record.kind!=='stdout') throw Error('Second frame missing before EOF');
        const stop=modal().querySelector('[aria-label="Stop this task"]');
        if(!stop.getBoundingClientRect().width) throw Error('Stop is unavailable');
        stop.click();
        await until(async()=> (await invoke(manage,{action:'list'})).some(
          task=>task.task_id===stream.task_id&&task.state==='finished'));
        await until(()=>modal()?.querySelector('[aria-label="Finished (1)"]'));
        session.automaticTurn=false;
        const waiting=await start('/events?channel=shipments',{format:'sse',resume:{}});
        await until(async()=> (await invoke(manage,{action:'list'})).some(
          task=>task.task_id===waiting.task_id&&task.state==='waiting_for_http'));
        await until(()=>modal()?.textContent.includes('Waiting for the HTTP service'));
        const address=modal().querySelector('.abele-background-command-text')?.textContent;
        if(!address?.endsWith('/events') || address.includes('channel'))
          throw Error('HTTP row did not display the replay path without query values');
        return true;
      };
      window.__sampleHttpFail=async()=>{
        session.automaticTurn=false;
        const failed=await start('/failed',{format:'lines'});
        await until(async()=> (await invoke(manage,{action:'list'})).some(
          task=>task.task_id===failed.task_id&&task.state==='finished'));
        (await until(()=>modal()?.querySelector('[aria-label="Finished (2)"]'))).click();
        await until(()=>modal()?.textContent.includes('HTTP 404'));
        return true;
      };
      return true;
    })()`,
        90_000
      )
    ).toBe('true')
    expect(closed).toBe(false)
    columnShot(`${shots}/${layout}-http-running.png`)
    expect(await evalLong('window.__sampleHttpWait()', 90_000)).toBe('true')
    expect(closed).toBe(true)
    columnShot(`${shots}/${layout}-http-waiting.png`)
    expect(await evalLong('window.__sampleHttpFail()', 30_000)).toBe('true')
    columnShot(`${shots}/${layout}-http-failed.png`)
  } finally {
    await evalLong('window.__sampleHttpCleanup?.()').catch(() => undefined)
    await unexpose?.().catch(() => undefined)
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

it(
  'delivers background HTTP before EOF and stops the connection',
  () => exercise(onPhone() ? 'phone' : 'desktop'),
  240_000
)

if (!onPhone())
  it('shows HTTP task states on a 390 by 844 phone', async () => {
    await enterPhone(390, 844)
    try {
      await exercise('phone-emulated')
    } finally {
      await reloadApp('app.emulateMobile(false)')
    }
  }, 300_000)
