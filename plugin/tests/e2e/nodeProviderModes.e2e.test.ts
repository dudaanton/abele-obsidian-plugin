import { modalDismiss } from './helpers/modalDismiss'
import { expect, it } from 'vitest'
import { enterPhone, evalJson, evalLong, reloadApp } from './helpers/obsidianCli'
import { targets } from './helpers/target'
import { shotDir } from './helpers/shots'

targets('desktop', 'phone')
const shots = shotDir('abele-node-provider-modes')

it('shows owner modes, exact settings and effective delegation policy on a real screen', async () => {
  const alreadyMobile = evalJson<boolean>('!!app.isMobile')
  for (const phone of alreadyMobile ? [true] : [false, true]) {
    try {
      if (phone && !alreadyMobile) await enterPhone(390, 844)
      const result = JSON.parse(
        await evalLong(
          `(async () => {
    const pages = window.__e2eHost?.surfaces ?? document;
    const api = window.__abeleTest;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const until = async fn => { for(let i=0;i<200;i++){const value=fn();if(value)return value;await wait(50)}throw Error('Permission screen did not appear: '+fn) };
    const close = async () => { for(const doc of window.__e2eHost?.surfaces.pages() ?? [document])for(const b of (${modalDismiss})(doc, true))b.click();await until(()=>!pages.querySelector('.modal.abele-modal'));await wait(100) };
    const shot = async name => {
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await wait(150);
      const path = ${JSON.stringify(shots)} + '/' + (app.isMobile ? 'phone-' : 'desktop-') + name + '.png';
      if(window.__e2eHost) { const r=await window.__e2eHost.shot(path);if(String(r).startsWith('no picture:'))throw Error(r) }
      else require('fs').writeFileSync(path,(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
    };
    const states = {};
    try {
      await api.openNodeSessionFixture('idle');
      const chats=api.ChatService.getInstance(), presenter=chats.getNodeSession(chats.activeTabId.value);
      presenter.providerReports.value.push({provider:'codex',available:true,configuration:{per_action_approval:false,permission_modes:['manual','bypassPermissions']},capabilities:{}});
      const root=await until(()=>pages.querySelector('.abele-node-chat'));
      const surfaces=window.__e2eHost?.surfaces
      const before=surfaces?.menus()
      root.querySelector('.abele-node-chat__agent').click();
      const picker=await until(()=>surfaces ? surfaces.openedMenu(before) : document.querySelector('.menu'));
      const choices=[...picker.querySelectorAll('.menu-item')].filter(el=>el.querySelector('.menu-item-title')?.textContent.includes('Codex'));
      states.picker=choices.length===1 && !!choices[0].querySelector('.abele-node-provider-blocked');
      await shot('picker');
      choices.find(el=>el.textContent.trim().startsWith('Codex')).click();
      const blockedSettings=await until(()=>pages.querySelector('.abele-agent-editor'));
      await until(()=>blockedSettings.querySelector('.abele-node-permission-warning'));
      await shot('picker-blocked-settings');await close();
      await api.closeNodeSessionFixture();
      await api.openNodeSessionFixture('letter');
      const overridden=chats.getNodeSession(chats.activeTabId.value);
      await overridden.control.change({mode:'plan'});
      await overridden.send('Continue the sample plan.');
      const configurations=api.nodeSessionCalls.filter(call=>call.method==='session.configure');
      states.sessionOverride=configurations.length===1 && configurations[0].params[1].permission_mode==='plan';
      await api.closeNodeSessionFixture();
      api.openDialog('node-agent-permissions',{agentInherit:true});
      const inherited=await until(()=>pages.querySelector('.abele-agent-editor'));await until(()=>inherited.querySelector('select'));await wait(150);
      states.inherit=[...inherited.querySelectorAll('select')].some(select=>select.value==='inherit');
      await shot('agent-settings-inherited');await close();
      api.openDialog('node-agent-permissions');
      const settings=await until(()=>pages.querySelector('.abele-agent-editor'));await until(()=>settings.querySelector('select'));await wait(150);
      states.settings=settings.textContent.includes('Without asking') && settings.textContent.includes("Codex can't ask before each action, so it won't start here. Choose Without asking.") && !settings.textContent.includes('--claude-allow-bypass') && settings.textContent.includes('Asks before each action.');
      await shot('agent-settings');
      const select=[...settings.querySelectorAll('select')].find(el=>[...el.options].some(option=>option.value==='confirm-all') && [...el.options].some(option=>option.value==='allow-all'));
      const configured=api.AgentRegistry.getInstance().list({includeUtility:true,includeNode:true}).find(agent=>agent.node?.id==='sample-permission-node');
      states.ownerChoice=select?.value==='confirm-all' && configured?.permissionMode==='confirm-all';
      select.value='allow-all';select.dispatchEvent(new Event('change',{bubbles:true}));await wait(150);
      states.ownerChoice=states.ownerChoice && configured.permissionMode==='allow-all';
      states.settings=states.settings && settings.textContent.includes('Edits files in its folder without asking and stays inside it.') && !settings.textContent.includes("Codex can't ask before each action, so it won't start here. Choose Without asking.");
      await shot('agent-settings-without-asking');await close();
      for(const state of ['refused','node-opt-in','running','unknown']) {
        api.openDialog('node-delegation-card',{permissionState:state});
        const card=await until(()=>pages.querySelector('.abele-node-delegation'));await wait(150);
        const child=card.querySelector('[aria-label="Open child chat"]');
        const info=card.querySelector('.setting-item-info');
        if(child && info && child.getBoundingClientRect().top>=info.getBoundingClientRect().bottom)throw Error('Child action moved below the card header');
        const reason=card.querySelector('.abele-node-tool-permissions__reason');
        if(reason && reason.getBoundingClientRect().right>card.getBoundingClientRect().right)throw Error('Refusal text overflows the card');
        if(reason){
          const guidance=reason.querySelector('span[title]');
          if(guidance.ownerDocument.defaultView.getComputedStyle(guidance).whiteSpace!=='normal' || guidance.scrollHeight>guidance.clientHeight+2)throw Error('Refusal guidance is truncated');
          const dot=reason.querySelector('.abele-status-dot');
          if(dot)throw Error('Quiet delegation refusal repeats the status dot');
        }
        if(state==='node-opt-in'){
          const meta=card.querySelector('.abele-node-delegation__meta');
          const glyph=meta.querySelector('[aria-label="Tool permission mode: Without asking"]');
          const walker=meta.ownerDocument.createTreeWalker(meta,NodeFilter.SHOW_TEXT);let textNode;
          while(walker.nextNode())if(walker.currentNode.textContent.includes('Refused'))textNode=walker.currentNode;
          if(!textNode||!glyph)throw Error('Refusal status or permission mode missing');
          const range=meta.ownerDocument.createRange();range.setStart(textNode,textNode.textContent.indexOf('Refused'));range.setEnd(textNode,textNode.textContent.indexOf('Refused')+7);
          const line=range.getBoundingClientRect(), mark=glyph.getBoundingClientRect();
          if(mark.top>=line.bottom || mark.bottom<=line.top)throw Error('Mode glyph detached from final metadata line');
        }
        if(card.querySelector('details'))throw Error('Delegation details bypass the shared Disclosure');
        const text=card.textContent;
        states[state]=state==='refused' ? text.includes("can't ask before each action") && [...card.querySelectorAll('button')].some(b=>b.textContent.includes('Open agent settings'))
          : state==='node-opt-in' ? text.includes('On the node, allow running without asking:')
          : state==='running' ? !!card.querySelector('[aria-label="Tool permission mode: Without asking"]') : !card.querySelector('[aria-label="Tool permission mode: Without asking"],[aria-label="Tool permission mode: Ask"]');
        await shot('delegation-'+state);
        if(state==='node-opt-in'){
          card.querySelector('.abele-disclosure__control').click();await until(()=>card.querySelector('textarea'));
          if(card.querySelector('textarea').value!=='abele-node service flags set --allow-bypass on')throw Error('Missing node opt-in command');
          if(card.querySelector('textarea').scrollHeight > card.querySelector('textarea').clientHeight + 2)throw Error('Node opt-in command clipped');
          await shot('delegation-node-opt-in-command');
        }
        if(state==='refused' || state==='node-opt-in'){
          [...card.querySelectorAll('button')].find(b=>b.textContent.includes('Open agent settings')).click();
          const exact=await until(()=>pages.querySelector('.abele-agent-editor'));
          await until(()=>exact.querySelector('select'));await shot('delegation-'+state+'-settings');
        }
        await close();
      }
      return JSON.stringify(states);
    } finally { await close();await api.closeNodeSessionFixture() }
  })()`,
          120000
        )
      )
      expect(result).toEqual({
        picker: true,
        settings: true,
        ownerChoice: true,
        sessionOverride: true,
        inherit: true,
        refused: true,
        'node-opt-in': true,
        running: true,
        unknown: true,
      })
    } finally {
      if (phone && !alreadyMobile) await reloadApp('app.emulateMobile(false)')
    }
  }
}, 240000)
