import { modalDismiss } from './helpers/modalDismiss'
/**
 * The agents list against a real node (`ABELE_NODE_CLI`) reached as a paired device: a connected
 * node is never listed as offline, a session at work shows under Working and opens its chat, and
 * an idle one stays out of the list. Pictured on a computer and a phone.
 */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { evalLong, reloadApp } from './helpers/obsidianCli'
import { waitForEval } from './helpers/waitForEval'
import { targets } from './helpers/target'
import { shotDir } from './helpers/shots'
import { PAIRED_PRELUDE, startPairedNode } from './helpers/pairedNode'

targets('desktop', 'phone')
const shots = shotDir('abele-agents-node')
let node: Awaited<ReturnType<typeof startPairedNode>> | undefined
beforeAll(async () => {
  await evalLong(`(async () => {
    const config = window.__abeleTest.AbeleConfig.getInstance()
    window.__agentsNodeAiEnabled = config.ai.enabled
    config.ai.enabled = true
    app.plugins.plugins.abele.syncAiFeatures()
    if (!app.commands.commands['abele:agents']) throw Error('Agents command was not registered')
    return true
  })()`)
})
afterAll(async () => {
  try {
    await node?.close()
  } finally {
    const reloadAi = JSON.parse(
      await evalLong(`(async () => {
      const reloadAi = window.__agentsNodeAiEnabled === false
      if (window.__agentsNodeAiEnabled !== undefined) {
        const config = window.__abeleTest.AbeleConfig.getInstance()
        config.ai.enabled = window.__agentsNodeAiEnabled
        app.plugins.plugins.abele.syncAiFeatures()
        if (reloadAi) await config.saveSettings()
        delete window.__agentsNodeAiEnabled
      }
      return JSON.stringify(reloadAi)
    })()`)
    ) as boolean
    if (reloadAi) {
      await reloadApp()
      await waitForEval(
        "!app.plugins.plugins.abele.starting && !app.commands.commands['abele:agents']"
      )
    }
  }
})

it('lists a connected node by what its sessions do, never as offline', async () => {
  node = await startPairedNode()
  const busy = await node.session('Sample busy session')
  // Each session owns its worktree; sharing the busy session's is rejected by the node.
  await node.session('Sample quiet session', undefined, await node.worktree())
  const tab = await node.open(busy, 'Sample busy session')
  const r = JSON.parse(
    await evalLong(
      `(async()=>{${PAIRED_PRELUDE}
      const close=async()=>{for(const doc of window.__e2eHost?.surfaces.pages() ?? [document])for(const b of (${modalDismiss})(doc, true))b.click();await wait(200)};
      const presenter=chats.getNodeSession(${JSON.stringify(tab)});
      await until(()=>presenter.binding.value!==undefined,'The session target');
      await presenter.send('slow');
      if(presenter.error.value||presenter.draftNotice.value)throw Error('Slow turn was not accepted: '+(presenter.error.value||presenter.draftNotice.value));
      const client=nodes.connection(${JSON.stringify(node.registration)}).client;
      let started=false;
      for(let i=0;i<300;i++){if((await client.sessionState(${JSON.stringify(busy)})).turn){started=true;break}await wait(100)}
      if(!started)throw Error('Slow turn did not start: '+JSON.stringify({state:await client.sessionState(${JSON.stringify(busy)}),error:presenter.error.value,notice:presenter.draftNotice.value,messages:presenter.messages.value}));
      await close();
      app.commands.executeCommandById('abele:agents');
      const root=await until(()=>(window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents'),'The agents list');
      try{
        await until(()=>root.textContent.includes('Sample busy session'),'The busy session in the list',30000);
      }catch(error){
        const attention=api.AgentsService.getInstance();
        const coverage=[...attention.nodeWatch.watched.values()].map(e=>({id:e.target.id,state:e.state,connection:e.connection?.state?.value,sameClient:e.connection?.client===client,rows:e.rows,loading:!!e.loading,removed:e.removed}));
        throw Error(String(error)+'; '+JSON.stringify({dialog:root.textContent,attention:{rows:attention.rows.value,incomplete:attention.incomplete.value,status:attention.status.value,disposed:attention.disposed,coverage},registrations:nodes.nodes.value,connection:nodes.connection(${JSON.stringify(node.registration)}).state.value,sessions:await client.listSessions(),busy:await client.sessionState(${JSON.stringify(busy)}),prompts:await client.prompts(${JSON.stringify(busy)},undefined,'pending')}));
      }
      const sections=[...root.querySelectorAll('.abele-fold-heading__text')].map(e=>e.textContent.trim());
      const text=root.textContent;
      const path=${JSON.stringify(shots)}+'/agents-node-online-'+(app.isMobile?'phone':'desktop')+'.png';
      if(window.__e2eHost)await window.__e2eHost.shot(path);
      else require('fs').writeFileSync(path,(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
      const row=[...root.querySelectorAll('.abele-agents__row')].find(e=>e.textContent.includes('Sample busy session'));
      row.click();
      await until(()=>!(window.__e2eHost?.surfaces ?? document).querySelector('.abele-agents'),'The list closing on open');
      const active=chats.activeTabId.value;
      try{await presenter.interrupt?.()}catch{}
      return JSON.stringify({sections,offline:text.includes('Offline'),cannot:text.includes("Can't load"),quiet:text.includes('Sample quiet session'),active})})()`,
      120000
    )
  ) as { sections: string[]; offline: boolean; cannot: boolean; quiet: boolean; active: string }
  expect(r.sections).toContain('Working')
  expect(r.sections).not.toContain('Offline')
  expect(r.offline).toBe(false)
  expect(r.cannot).toBe(false)
  expect(r.quiet).toBe(false)
  expect(r.active).toBe(tab)
}, 300000)
