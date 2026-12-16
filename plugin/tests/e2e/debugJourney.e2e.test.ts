import { createFixtureTab } from './helpers/phoneFixtureWorkspace'
// A disposable program, the visible debugger controls, and the actual recorded-data agent tool.
// Needs the node's pinned JavaScript debugger; never starts a live agent provider.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { evalAsync } from './helpers/githubLive'
import { evalLong, evalRaw } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { settledGeometry } from '../helpers/settledGeometry'
import type { AgentToolResult } from '@/ai/client'
targets('desktop')

const SHOTS = shotDir('abele-debug-journey')
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function inAppLong<T>(script: string): Promise<T> {
  try {
    return JSON.parse(await evalLong(script, 150_000)) as T
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\nnode: ${daemonExit || 'running'}\n${daemonErrors.slice(-1200)}`
    )
  }
}
/** What the app answered, or why not, with what the node said on its way out. */
function inApp<T>(script: string): T {
  try {
    const raw = evalRaw(script, 120_000)
    try {
      return JSON.parse(raw) as T
    } catch {
      throw new Error(`Not JSON from the app: ${raw.slice(0, 12000)}`)
    }
  } catch (e) {
    throw new Error(
      `node: ${daemonExit || 'running'}\n${daemonErrors.slice(-1200)}\n${e instanceof Error ? e.message : String(e)}`
    )
  }
}
const prelude = `const wait=ms=>new Promise(r=>setTimeout(r,ms)),until=async(fn,what,tries=300)=>{for(let i=0;i<tries;i++){const v=fn();if(v)return v;await wait(50)}await shot('journey-failure-'+what.replace(/[^a-z0-9]+/gi,'-'));throw Error('Did not converge: '+what+'; '+debugState0()+'; '+debugState()+'; events: '+await debugEvents())};
const api=window.__abeleTest,nodes=api.NodeService.getInstance(),chats=api.ChatService.getInstance();
const shot=async name=>{await wait(300);const image=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/'+name+'.png',image.toPNG())};
const item=(title,previous=[])=>[...document.querySelectorAll('.menu-item')].find(i=>!previous.includes(i.closest('.menu'))&&i.querySelector('.menu-item-title')?.textContent.trim()===title);
const press=el=>{el.click()};
const marginAt=(line,root)=>{const sel='button.abele-debug-source__point[aria-label^="Stop at line '+line+' "]';if(root)return root.querySelector(sel);return document.querySelector('.workspace-leaf.mod-active '+sel)??[...document.querySelectorAll(sel)].find(b=>b.offsetParent)};
const recordPoint=async (line,takes,root,options={})=>{
  const mark=await until(()=>marginAt(line,root),'margin of line '+line).catch(()=>{throw Error('no margin on line '+line+': '+JSON.stringify(app.workspace.getLeavesOfType('abele-node-file').map(l=>{const st=l.view.getState();return [st.path,!!st.debug,st.debug?.sourceId,l.containerEl.querySelectorAll('button.abele-debug-source__point').length]}))+' '+debugState())});
  // Menus from an earlier action can remain mounted while their close animation finishes.
  const previousMenus=[...document.querySelectorAll('.menu')];
  mark.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:40,clientY:200}));
  await until(()=>item('Add record point',previousMenus),'Add record point');
  if(options.menuShot)await shot(options.menuShot);
  press(item('Add record point',previousMenus));
  const input=await until(()=>document.querySelector('.abele-trace-point .multi-select-input'),'point editor');
  for(const t of takes){
    const offered=document.querySelector('.abele-trace-point [aria-label="Take '+t+'"]');
    if(offered){press(offered);await wait(100);continue}
    input.focus();input.value=t;input.dispatchEvent(new Event('input',{bubbles:true}));await wait(100);
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));await wait(100);
  }
  const pills=()=>[...document.querySelectorAll('.abele-trace-point .multi-select-pill-content')].map(p=>p.textContent.trim());
  // Says whether the editor was rebuilt under the typing (its input no longer in the page) or kept.
  await until(()=>takes.every(t=>pills().includes(t)),'takes listed').catch(()=>{throw Error('takes not listed: '+JSON.stringify({pills:pills(),editors:document.querySelectorAll('.abele-trace-point').length,inputKept:input.isConnected,typed:input.value,offered:[...document.querySelectorAll('.abele-trace-point__offer')].map(b=>b.textContent.trim())})+' '+debugState())});
  const pointEditor=document.querySelector('.abele-trace-point');
  pointEditor.scrollIntoView({block:'center'});await wait(150);
  const pane=pointEditor.closest('.cm-scroller').getBoundingClientRect();
  for(const el of [pointEditor,...pointEditor.querySelectorAll('.multi-select-pill,[aria-label="Keep (Enter)"],[aria-label="Leave as it was (Escape)"]')]){
    const rect=el.getBoundingClientRect();
    if(rect.left<Math.max(0,pane.left)-1||rect.right>Math.min(innerWidth,pane.right)+1)throw Error('Record editor overflows visible pane: '+JSON.stringify({left:rect.left,right:rect.right,pane:pane.right,width:innerWidth}));
  }
  if(options.when){const field=document.querySelector('.abele-trace-point__code input');field.value=options.when;field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('.abele-trace-point').scrollIntoView({block:'center'});if(options.shot)await shot(options.shot)}
  if(options.phoneShot){
    if(innerWidth!==390||innerHeight!==844)throw Error('Record editor capture requires a 390x844 viewport');
    const keep=pointEditor.querySelector('[aria-label="Keep (Enter)"]'),leave=pointEditor.querySelector('[aria-label="Leave as it was (Escape)"]');
    const when=pointEditor.querySelector('.abele-trace-point__code input'),note=pointEditor.querySelector('.abele-obsidian-input:not(.abele-trace-point__code) input');
    if(!keep||!leave||!when||!note||!pointEditor.querySelector('.multi-select-pill'))throw Error('Record editor fields, chips or actions are missing');
    for(const el of [pointEditor,when,note,keep,leave,...pointEditor.querySelectorAll('.multi-select-pill')]){
      const rect=el.getBoundingClientRect();
      if(!rect.width||!rect.height||rect.left<0||rect.right>innerWidth||rect.top<0||rect.bottom>innerHeight)throw Error('Record editor field or action is outside the phone viewport: '+JSON.stringify({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}));
    }
    await shot(options.phoneShot);
  }
  press(document.querySelector('.abele-trace-point [aria-label="Keep (Enter)"]'));
  // The first record point of a project asks once where its runs go: the offered folder.
  // Consent can arrive after a slow project RPC; keep observing it until the save finishes.
  let confirmedFolder=false;
  const confirmFolder=()=>{const keep=[...document.querySelectorAll('.modal-container .modal button')].find(b=>b.textContent.trim()==='Keep them here');if(keep&&!confirmedFolder){confirmedFolder=true;press(keep)}};
  await until(()=>{confirmFolder();return !document.querySelector('.abele-trace-point')},'record point consent and save');
  if(options.approve)await options.approve();
  const said=()=>[...document.querySelectorAll('button.abele-debug-source__point')].map(b=>b.getAttribute('aria-label')).filter(l=>l&&!l.startsWith('Stop at line')).join(' | ');
  await until(()=>{confirmFolder();return said().startsWith('Record point ·')},'record point confirmed: '+said(),400).catch(()=>{throw Error('record point not confirmed: '+debugState())});
};
window.__dbgLog=[];if(!console.__wrapped){const d=console.debug.bind(console);console.debug=(...a)=>{if(/^\\[(debugger|trace|Abele node)\\]/.test(String(a[0])))window.__dbgLog.push(a.map(x=>x instanceof Error?x.message+' '+(x.code??''):typeof x==='string'?x:JSON.stringify(x)?.slice(0,300)).join(' '));d(...a)};console.__wrapped=true}
const debugEvents=async()=>{const b=api.DebuggerService.instance.active.value,s=b?.controller.snapshot;if(!s)return null;try{return JSON.stringify(await b.connection.client.request('debugger.v1.replay',{cursor:{debug_session_id:s.debug_session_id,incarnation:s.incarnation,event_seq:0}}))}catch(e){return String(e)}};
const debugState=()=>JSON.stringify({log:window.__dbgLog.slice(-10),notices:[...document.querySelectorAll('.notice')].map(n=>n.textContent)})+' '+debugState0();
const debugState0=()=>{const b=api.DebuggerService.instance.active.value,c=b?.controller,n=c?.snapshot,sdk=b?.sessionId?b.connection.client.debugger.current(b.sessionId):null;return JSON.stringify({sdk:sdk&&{observation:sdk.observation,reason:sdk.reason,lifecycle:sdk.snapshot?.lifecycle,execution:sdk.snapshot?.execution},recent:window.__dbgLog.slice(-5),highlight:[...document.querySelectorAll(".abele-debug-source__line_here")].filter(e=>e.offsetParent).map(e=>e.textContent),status:c?.session.status,error:c?.error,lifecycle:n?.lifecycle,execution:n?.execution,threads:n?.threads?.map(t=>[t.status,t.stop?.reason,t.stop?.description,t.stop?.hit_breakpoint_ids?.length]),identity:n?.target.build_identity,bps:n?.breakpoints?.map(x=>[x.source_id,x.line,x.status]),known:c?.knownBreakpoints?.().map(x=>[x.sourceId,x.line,x.state,x.file]),points:b?.trace?.points?.map(p=>p.breakpoint_id.slice(0,6)),actions:c?.actions?.slice(-3).map(a=>[a.kind,a.status,a.result])})};
const goOn=async()=>{
  const go=await until(()=>[...document.querySelectorAll('[aria-label="Continue (F5)"]')].find(b=>!b.classList.contains('is-disabled')&&!b.hasAttribute('disabled')),'Continue offered');
  press(go);
};`

let child: ChildProcess | undefined
let inspected: ChildProcess | undefined
let dir = ''
let port = 0
let token = ''
let repo = ''
let registration = ''
let daemonErrors = ''
let daemonExit = ''
let folder: Record<string, string> = {}

const JS = [
  'function inspectItem(n) {',
  '  const item = { count: n, nested: { label: "sample-" + n } }',
  '  return item',
  '}',
  'function calculate(n) {',
  '  const item = inspectItem(n)',
  '  if (n === 60) throw new Error("Synthetic calculation failure")',
  '  return item.count * 2',
  '}',
  'let next = 0',
  'setInterval(() => console.log(calculate(next++)), 200)',
  '',
].join('\n')

/** Registers the node, its folder and a chat in the app; a phone run starts after a reload, so again. */
function openChat() {
  const r = inApp<{
    registration: string
    target: Record<string, string>
  }>(`(async()=>{${prelude}
    const existing=nodes.nodes.value.find(n=>n.label==='Program fixture');if(existing){
      for(const id of [...chats.tabOrder.value].filter(id=>id.startsWith('node:'+existing.id+':')))chats.closeTab(id);
      for(const type of ['abele-node-file','abele-debug-view','abele-trace-run','abele-trace-value'])for(const leaf of app.workspace.getLeavesOfType(type))leaf.detach();
      api.DebuggerService.instance.destroy();
      nodes.remove(existing.id);
    }
    const node=await nodes.add('Program fixture','http://127.0.0.1:${port}',${JSON.stringify(token)}),client=nodes.connection(node.id).client;
    const project=await client.registerProject(${JSON.stringify(repo)},'trusted');
    const workspaces=await client.listWorkspaces(project.project_id),workspace=(workspaces.items??workspaces)[0];
    await client.nodePath.execution({project_id:project.project_id,target:{kind:'workspace',workspace_id:workspace.workspace_id},enabled:true},crypto.randomUUID());
    const s=await client.nodePath.createSession({title:'Program fixture',provider:'fake',target:{kind:'workspace',workspace_id:workspace.workspace_id}},crypto.randomUUID());
    await chats.openNodeSession({kind:'node-session',registrationId:node.id,nodeId:node.expectedNodeId,sessionId:s.session_id,title:s.title});
    await chats.revealSidebar({focus:false});
    await until(()=>[...document.querySelectorAll('.abele-node-chat[data-session-title="Program fixture"] [aria-label="More chat actions"]')].some(e=>e.offsetParent),'chat open');
    return {registration:node.id,target:{nodeId:node.expectedNodeId,registrationId:node.id,projectId:project.project_id,kind:'workspace',id:workspace.workspace_id}}
  })()`)
  registration = r.registration
  folder = r.target
}

beforeAll(async () => {
  const cli = process.env.ABELE_NODE_CLI
  if (!cli) throw new Error('Set ABELE_NODE_CLI to the built daemon CLI')
  mkdirSync('../.scratch', { recursive: true })
  dir = realpathSync(mkdtempSync(resolve('../.scratch/debug-journey-')))
  repo = resolve(dir, 'repo')
  const state = resolve(dir, 'state')
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'src/journey.cjs'), JS)
  writeFileSync(join(repo, 'src/later.cjs'), 'module.exports = function sample() { return 7 }\n')
  writeFileSync(join(repo, 'src/unmapped.ts'), 'export const sample: number = 7\n')
  writeFileSync(
    join(repo, 'src/attached.cjs'),
    'setInterval(() => console.log("sample tick"), 200)\n'
  )
  inspected = spawn(
    process.execPath,
    ['--inspect-brk=127.0.0.1:0', join(repo, 'src/attached.cjs')],
    {
      cwd: repo,
      stdio: ['ignore', 'ignore', 'pipe'],
    }
  )
  inspected.stderr!.resume()
  // A plain folder, not a repository: the chat runs in the folder itself.
  const fake = resolve('tests/fixtures/nodeClaude.mjs')
  const created = spawnSync(
    process.execPath,
    [cli, 'token', 'create', 'fixture', '--state-dir', state, '--claude-path', fake, '--json'],
    { encoding: 'utf8' }
  )
  expect(created.status, created.stderr).toBe(0)
  token = (JSON.parse(created.stdout) as { token: string }).token
  const installed = spawnSync(
    process.execPath,
    [cli, 'debugger', 'install', 'js', '--state-dir', state, '--json'],
    { encoding: 'utf8', timeout: 60000 }
  )
  expect(installed.status, installed.stderr).toBe(0)
  child = spawn(
    process.execPath,
    [
      cli,
      'start',
      '--state-dir',
      state,
      '--port',
      '0',
      '--claude-path',
      fake,
      '--debugger',
      '--json',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let output = ''
  let errors = ''
  child.stdout!.on('data', (b) => {
    output += b
    daemonErrors = (daemonErrors + new Date().toISOString() + ' ' + b).slice(-16000)
  })
  child.stderr!.on('data', (b) => {
    errors += b
    daemonErrors = (daemonErrors + new Date().toISOString() + ' ' + b).slice(-16000)
  })
  child.on('exit', (code, signal) => (daemonExit = `daemon exited ${code ?? signal}`))
  for (let i = 0; !output.includes('"listening"'); i++) {
    if (i > 500 || child.exitCode !== null) throw Error(errors || 'Daemon startup deadline')
    await wait(20)
  }
  port = (
    JSON.parse(output.split('\n').find((l) => l.includes('"listening"'))!) as { port: number }
  ).port
  openChat()
}, 120000)

afterAll(async () => {
  try {
    evalRaw(
      `(()=>{const api=window.__abeleTest,chats=api.ChatService.getInstance();for(const t of ['abele-trace-run','abele-trace-value','abele-node-file'])for(const l of app.workspace.getLeavesOfType(t))l.detach();for(const id of chats.tabOrder.value.filter(id=>id.startsWith('node:'+${JSON.stringify(registration)}+':')))chats.closeTab(id);if(${JSON.stringify(registration)})api.NodeService.getInstance().remove(${JSON.stringify(registration)});return true})()`
    )
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise<void>((r) => child!.once('exit', () => r()))
      child.kill('SIGTERM')
      await stopped
    }
    if (inspected && inspected.exitCode === null && inspected.signalCode === null) {
      const stopped = new Promise<void>((r) => inspected!.once('exit', () => r()))
      inspected.kill('SIGTERM')
      await stopped
    }
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

/**
 * Runs `program` from the chat menu, picked in the program picker; the files open before it take
 * record points too. `via` is the menu item: Debug asks for a program while the chat has no session.
 */
const RUN = (program: string, shots = '', via = 'Run a program') => `
  const previousSession=api.DebuggerService.instance.active.value?.sessionId;
  document.querySelector('.abele-node-chat [aria-label="More chat actions"]').click();
  await until(()=>item(${JSON.stringify(via)}),${JSON.stringify(via + ' in the menu')});
  ${shots ? `await shot(${JSON.stringify(shots + '-menu')});` : ''}
  press(item(${JSON.stringify(via)}));
  const field=await until(()=>document.querySelector('.modal-container .prompt input.prompt-input'),'program asked');
  field.value=${JSON.stringify(program)};field.dispatchEvent(new Event('input',{bubbles:true}));
  ${shots ? `await shot(${JSON.stringify(shots + '-picker')});` : ''}
  press(await until(()=>[...document.querySelectorAll('.modal-container .prompt .suggestion-item')].find(r=>r.querySelector('.suggestion-title')?.textContent.trim()===${JSON.stringify(program)}),'the program offered'));
  await until(()=>document.querySelector('.modal.abele-modal'),'launch options');
  const stopAtStart=document.querySelector('.modal.abele-modal [role="checkbox"][aria-label="Stop at start"]');
  if(stopAtStart?.getAttribute('aria-checked')==='false') press(stopAtStart);
  press(await until(()=>[...document.querySelectorAll('.modal.abele-modal button')].find(el=>el.textContent.trim()==='Run a program'),'launch options confirmation'));
  await until(()=>{const b=api.DebuggerService.instance.active.value;return b?.sessionId&&b.sessionId!==previousSession},'new debug session',600);
  await until(()=>{const c=api.DebuggerService.instance.active.value?.controller;return c?.session.status==='paused'&&c.session.frames.some(f=>f.file)},'paused program stack ready',600);
  await until(()=>app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().path===${JSON.stringify(program)}&&l.containerEl.querySelector('.abele-debug-source__point')),'debug source loaded',600);
  await until(()=>{const b=document.querySelector('[aria-label="Continue (F5)"]');return b&&b.offsetParent&&!b.disabled},'visible Continue offered',600);`

it('restarts an ended folder program through node RPC without a debugger presenter', async () => {
  const result = await inAppLong<{
    differentSession: boolean
    conversation: unknown
  }>(`(async()=>{${prelude}
    const client=nodes.connection(${JSON.stringify(registration)}).client;
    let id;
    const state=async()=> (await client.request('debugger.v1.status',{debug_session_id:id})).snapshot;
    const stopped=async label=>{
      for(let i=0;i<100;i++){
        const s=await state();
        if(s.execution==='stopped')return s;
        if(['terminated','detached','failed','connection-lost'].includes(s.lifecycle))throw Error(label+' ended before its first stop: '+JSON.stringify(s));
        await client.request('debugger.v1.wait',{debug_session_id:id,incarnation:s.incarnation,after_event_seq:s.event_seq,wait_id:crypto.randomUUID(),kinds:['stopped','lifecycle'],timeout_ms:200});
      }
      throw Error(label+' did not stop: '+JSON.stringify(await state()));
    };
    const stop=async()=>{
      const s=await state();
      if(['terminated','detached','failed','connection-lost'].includes(s.lifecycle))return;
      const r=await client.request(s.target.process_ownership==='owned'?'debugger.v1.terminate':'debugger.v1.detach',{operation_id:crypto.randomUUID(),debug_session_id:id,incarnation:s.incarnation,expected_state_revision:s.state_revision});
      if(r.outcome!=='completed')throw Error('Native stop did not complete: '+JSON.stringify(r));
    };
    try{
      const started=await client.request('debugger.v1.start',{operation_id:crypto.randomUUID(),folder:{kind:'workspace',workspace_id:${JSON.stringify(folder.id)}},program:'src/journey.cjs',argv:[],sources:[]});
      id=started.debug_session_id;
      await stopped('Initial native launch');
      await stop();
      const previous=id;
      const restarted=await client.request('debugger.v1.restart',{operation_id:crypto.randomUUID(),debug_session_id:previous});
      id=restarted.debug_session_id;
      const s=await stopped('Native restart');
      return {differentSession:id!==previous,conversation:s.target.conversation_id};
    }finally{if(id)await stop()}
  })()`)
  expect(result).toEqual({ differentSession: true, conversation: null })
}, 120000)

it.each(['desktop', 'phone'])(
  'opens pending margin menus without a debug session on %s',
  async (device) => {
    writeFileSync(join(repo, 'src/pending.cjs'), 'const sample = 1\nconsole.log(sample)\n')
    openChat()
    const probe = () =>
      inAppLong(`(async()=>{${prelude}
      const service=api.DebuggerService.instance;
      const binding=service.folderBinding(${JSON.stringify(folder)});
      if(binding?.controller.current)await binding.controller.command('stop');
      const leaf=(${createFixtureTab})(app.workspace);
      try {
        await leaf.setViewState({type:'abele-node-file',active:true,state:{kind:'file',target:${JSON.stringify(folder)},path:'src/pending.cjs'}});
        const mark=await until(()=>marginAt(1,leaf.containerEl),'pending source margin');
        press(mark);
        await until(()=>leaf.containerEl.querySelector('.abele-breakpoint-mark_pending'),'pending breakpoint');
        for(const control of ['marker','number']) {
          // A pending marker has a different accessible label from an empty line.
          const el=control==='marker'?leaf.containerEl.querySelector('button.abele-debug-source__point[data-line="1"]'):[...leaf.containerEl.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].find(el=>el.textContent.trim()==='1'&&getComputedStyle(el).visibility!=='hidden');
          if(!el)throw Error('Missing pending menu target: '+control);
          if(!el.isConnected)throw Error('Detached pending menu target: '+control);
          const rect=el.getBoundingClientRect();
          if(!rect.width||!rect.height)throw Error('Invisible pending menu target: '+control);
          el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:rect.left+2,clientY:rect.top+2}));
          for(const title of ['Remove breakpoint','Edit condition','Hit count','Disable breakpoint','Add record point'])await until(()=>item(title),'pending menu '+title);
          if(${JSON.stringify(device)}==='desktop') {
            await until(()=>{
              const menu=item('Remove breakpoint')?.closest('.menu');
              if(!menu)return false;
              const bounds=menu.getBoundingClientRect();
              const dx=Math.max(bounds.left-(rect.left+2),0,rect.left+2-bounds.right);
              const dy=Math.max(bounds.top-(rect.top+2),0,rect.top+2-bounds.bottom);
              return bounds.width>0&&bounds.height>0&&Math.hypot(dx,dy)<=40;
            },'pending menu near '+control);
          }
          await shot('pending-menu-${device}-'+control);
          document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
          await wait(100);
        }
        return true;
      } finally {
        if(service.pendingBreakpoints(${JSON.stringify(folder)},'src/pending.cjs').includes(1))service.togglePendingBreakpoint(${JSON.stringify(folder)},'src/pending.cjs',1);
        leaf.detach();
      }
    })()`)
    expect(await (device === 'phone' ? withEmulatedPhone(probe) : probe())).toBe(true)
  },
  240000
)

it.each(['desktop', 'phone'])(
  'opens folder debugging from the node menu without any chat on %s',
  async (device) => {
    const probe = async (name: string) => {
      const result = await inAppLong<{
        conversation: unknown
        chats: number
        sessions: number
      }>(`(async()=>{${prelude}
      const visible=selector=>[...document.querySelectorAll(selector)].find(e=>e.offsetParent);
      const registration=${JSON.stringify(registration)},connection=nodes.connection(registration),client=connection.client;
      // The preceding phone probe reloads the app; the restored registration still needs admission.
      await connection.connect();
      for(const id of [...chats.tabOrder.value].filter(id=>id.startsWith('node:')))chats.closeTab(id);
      for(const session of await client.listSessions())await client.deleteSession(session.session_id);
      app.workspace.rightSplit.collapse();
      const model=api.NodePathService.getInstance().model(registration);
      await model.refresh();
      const target=model.targets.value.find(t=>t.projectId===${JSON.stringify(folder.projectId)});
      if(!target)throw Error('No registered folder target');
      await model.selectTarget(target);
      const leaf=app.workspace.getLeavesOfType('abele-node-sidebar')[0]??app.workspace.getLeftLeaf(false);
      await leaf.setViewState({type:'abele-node-sidebar',active:true,state:{registrationId:registration}});
      await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.expand();
      press(await until(()=>visible('.abele-node-place [aria-label^="What can be done"]'),'node main menu'));
      await until(()=>item('Run a program')&&!item('Run a program').classList.contains('is-disabled'),'folder run enabled');
      if(!item('Attach to a running program'))throw Error('No folder attach action');
      await shot(${JSON.stringify(name + '-node-menu')});
      const dismiss=async()=>{document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));await wait(250);await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.expand();await wait(250)};
      await dismiss();
      press(await until(()=>visible('.abele-node-place [aria-label^="What can be done"]'),'folder menu'));
      await until(()=>item('Run a program')&&!item('Run a program').classList.contains('is-disabled'),'folder menu ready');
      await shot(${JSON.stringify(name + '-folder-menu')});await dismiss();
      model.panelMode.value='files';
      if(!visible('.abele-node-panel [data-path="src/journey.cjs"]'))press(await until(()=>visible('.abele-node-panel [data-path="src"]'),'source folder'));
      const file=await until(()=>visible('.abele-node-panel [data-path="src/journey.cjs"]'),'source file row'),r=file.getBoundingClientRect();
      file.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}));
      await until(()=>item('Run a program')&&!item('Run a program').classList.contains('is-disabled'),'file menu ready');
      await shot(${JSON.stringify(name + '-file-menu')});await dismiss();
      if(!app.commands.commands['abele:node-folder-debug-run'])throw Error('Folder debug command missing');
      press(await until(()=>visible('.abele-node-place [aria-label^="What can be done"]'),'node menu again'));
      await until(()=>item('Run a program')&&!item('Run a program').classList.contains('is-disabled'),'node menu ready');
      press(item('Run a program'));
      // The fixture project is already trusted: opening another program must not ask again.
      const input=await until(()=>document.querySelector('.prompt input'),'trusted-folder program picker');
      if([...document.querySelectorAll('.modal button')].some(b=>b.textContent.trim()==='Allow execution'))throw Error('Trusted folder asked for execution confirmation');
      input.value='src/journey.cjs';input.dispatchEvent(new Event('input',{bubbles:true}));
      press(await until(()=>[...document.querySelectorAll('.prompt .suggestion-item')].find(el=>el.textContent.includes('src/journey.cjs')),'program suggestion'));
      await until(()=>document.querySelector('.modal.abele-modal'),'launch options');
      const stopAtStart=document.querySelector('.modal.abele-modal [aria-label="Stop at start"]');
      if(stopAtStart?.getAttribute('aria-checked')==='false')press(stopAtStart);
      const previousBinding=api.DebuggerService.instance.active.value;
      press(await until(()=>[...document.querySelectorAll('.modal.abele-modal button')].find(el=>el.textContent.trim()==='Run a program'),'launch options confirmation'));
      await until(()=>api.DebuggerService.instance.active.value!==previousBinding&&api.DebuggerService.instance.active.value?.controller.session.status==='paused','new folder debugger paused',500);
      const binding=api.DebuggerService.instance.active.value;
      await shot(${JSON.stringify(name + '-debugger-no-chat')});
      if(api.DebuggerService.instance.active.value!==binding)throw Error('Initial observation replaced the selected session');
      await until(()=>visible('.abele-debug-panel'),'visible folder debugger');
      await until(()=>binding.controller.session.variables.length,'automatic frame scopes');
      const noOwnerApproval=()=>{if(document.querySelector(".abele-debug-view .abele-debug-action_asked"))throw Error("Owner control requested approval")};
      const scope=await until(()=>visible('.abele-debug-value_row .tree-item-self'),'scope row');
      press(scope);
      noOwnerApproval();
      await until(()=>{
        if(api.DebuggerService.instance.active.value!==binding)throw Error('Background observation replaced the selected session during inspection');
        return binding.controller.session.variables.some(v=>v.children);
      },'scope values loaded');
      await shot(${JSON.stringify(name)}+'-variables');
      if(!binding.connection.client.channel.channel.welcome.methods.includes('debugger.v1.exceptionBreakpoints.set'))throw Error('Exception filters not exposed');
      for(const label of ['Caught exceptions','Uncaught exceptions']){
        press(await until(()=>{const field=visible('[aria-label="'+label+'"]');return field&&field.getAttribute('aria-disabled')!=='true'?field:null},label+' ready'));
        await until(()=>binding.controller.exceptionFilters.length===(label==='Caught exceptions'?1:2),'exception filter saved');
      }
      visible('[aria-label="Caught exceptions"]').scrollIntoView({block:'center'});
      await shot(${JSON.stringify(name)}+'-exceptions');
      const frame=binding.controller.session.frames[binding.controller.session.frame],sourceId=api.DebuggerService.instance.debugFor(target,'src/journey.cjs').sourceId;
      const debugView=visible('.abele-debug-view');debugView.scrollTop=0;await wait(150);
      const toolbar=visible('.abele-debug-panel__toolbar').getBoundingClientRect();
      const selector=debugView.querySelector('.abele-debug-view__sessions')?.getBoundingClientRect();
      const program=visible('.abele-debug-panel__program').getBoundingClientRect();
      if(selector&&selector.bottom>toolbar.top+1)throw Error('Session selector overlaps debugger controls');
      if(toolbar.bottom>program.top+1)throw Error('Debugger controls overlap the frame row');
      await shot(${JSON.stringify(name)}+'-controls-layout');
      const showPoints=()=>[...document.querySelectorAll('.abele-debug-panel__group')].find(g=>g.querySelector(':scope > .tree-item-self .abele-tree-item__text')?.textContent==='Breakpoints').scrollIntoView({block:'center'});
      await binding.controller.setBreakpoint('sample-controls',sourceId,frame.line);
      const bpMenu=async()=>{
        const row=await until(()=>[...document.querySelectorAll('.abele-debug-panel .tree-item-self')].find(r=>r.querySelector('.abele-tree-item__text')?.textContent===frame.file.split('/').pop()+':'+frame.line),'breakpoint row');
        row.scrollIntoView({block:'center'});
        press(await until(()=>{const action=row.querySelector('[aria-label="Breakpoint options"]');return action&&!action.disabled?action:null},'breakpoint actions ready'));
        await until(()=>item('Edit condition'),'breakpoint menu');
      };
      await bpMenu();await shot(${JSON.stringify(name)}+'-breakpoint-menu');
      if(binding.controller.supportsHitCondition){
        press(item('Hit count'));
        const count=await until(()=>visible('.modal input[aria-label="Hit count"]'),'hit count editor');
        count.value='3';count.dispatchEvent(new Event('input',{bubbles:true}));
        await shot(${JSON.stringify(name)}+'-hit-count-editor');
        press([...count.closest('.modal').querySelectorAll('button')].find(b=>b.offsetParent&&b.textContent.trim()==='Save'));
        await until(()=>binding.controller.snapshot.breakpoints.some(b=>b.hit_condition==='3'),'hit count saved');
        noOwnerApproval();
        await bpMenu();
      }else if(!item('Hit count is not supported by this node'))throw Error('Missing hit-count fallback');
      press(item('Edit condition'));
      const condition=await until(()=>visible('.modal input[aria-label="Edit condition"]'),'condition editor');
      condition.value='1 < 2 && "a" < "b"';condition.dispatchEvent(new Event('input',{bubbles:true}));
      await shot(${JSON.stringify(name)}+'-condition');
      press([...condition.closest('.modal').querySelectorAll('button')].find(b=>b.offsetParent&&b.textContent.trim()==='Save'));
      noOwnerApproval();
      await until(()=>binding.controller.snapshot.breakpoints.some(b=>b.condition==='1 < 2 && "a" < "b"'),'condition saved verbatim');
      await bpMenu();press(item('Log message'));
      const logMessage=await until(()=>visible('.modal input[aria-label="Log message"]'),'log message editor');
      logMessage.value='sample {1 < 2 && "a" < "b"}';logMessage.dispatchEvent(new Event('input',{bubbles:true}));
      await shot(${JSON.stringify(name)}+'-log-message');
      press([...logMessage.closest('.modal').querySelectorAll('button')].find(b=>b.offsetParent&&b.textContent.trim()==='Save'));
      noOwnerApproval();
      await until(()=>binding.controller.snapshot.breakpoints.some(b=>b.log_message==='sample {1 < 2 && "a" < "b"}'),'log message saved verbatim');
      showPoints();
      await shot(${JSON.stringify(name)}+'-log-point');
      await bpMenu();press(item('Disable breakpoint'));
      await until(()=>binding.controller.knownBreakpoints().some(b=>b.id==='sample-controls'&&!b.enabled),'disabled breakpoint');
      if(binding.controller.supportsNativeEnabled&&!binding.controller.snapshot.breakpoints.some(b=>b.breakpoint_id==='sample-controls'&&b.enabled===false))throw Error('Disabled point was not retained on node');
      showPoints();
      await shot(${JSON.stringify(name)}+'-breakpoint-disabled');
      press(visible('[aria-label="Remove all breakpoints"]'));
      await until(()=>!binding.controller.knownBreakpoints().length,'all breakpoints removed');
      showPoints();
      await shot(${JSON.stringify(name)}+'-breakpoints-empty');
      const debugLeaf=app.workspace.getLeavesOfType('abele-debug-view')[0];
      const sourceLeaf=app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().path==='src/journey.cjs');
      await app.workspace.revealLeaf(sourceLeaf);app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();
      await recordPoint(frame.line,['next'],undefined,{when:'1 < 2 && "a" < "b"',menuShot:${JSON.stringify(name)}+'-gutter-menu',shot:${JSON.stringify(name)}+'-record-point-editor',phoneShot:${JSON.stringify(device === 'phone' ? 'record-point-editor-phone' : undefined)},approve:async()=>{await app.workspace.revealLeaf(debugLeaf);app.workspace.rightSplit.expand();noOwnerApproval()}});
      await until(()=>binding.trace.breakpoints().some(b=>b.kind==='record'&&b.when==='1 < 2 && "a" < "b"'),'conditional record point saved');
      const recordMark=await until(()=>sourceLeaf.containerEl.querySelector('.abele-breakpoint-mark_record')?.closest('button'),'record marker');
      recordMark.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:40,clientY:200}));
      await until(()=>item('Disable record point'),'record-point menu label');
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
      await until(()=>!document.querySelector('.menu'),'record-point menu closed');
      showPoints();
      await shot(${JSON.stringify(name)}+'-record-point');
      const watch=await until(()=>{const field=visible('.abele-debug-panel__add input');return field&&!field.disabled?field:null},'watch input ready');
      watch.value='1 < 2 && "a" < "b"';watch.dispatchEvent(new Event('input',{bubbles:true}));
      watch.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
      noOwnerApproval();
      await until(()=>binding.controller.session.watches.some(w=>w.value==='true'),'approved watch value');
      for(let round=0;round<11;round++){
        await wait(2000);
        const current=binding.controller;
        if(current.session.status!=='paused'||!current.session.frames.length||!current.session.variables.length||current.error)
          throw Error('Watch disturbed the paused view: '+debugState());
      }
      noOwnerApproval();
      await app.workspace.revealLeaf(debugLeaf);app.workspace.rightSplit.expand();
      await wait(600);
      if(!app.workspace.rightSplit.containerEl.offsetWidth){app.workspace.rightSplit.collapse();await wait(500);app.workspace.rightSplit.expand()}
      const watchField=await until(()=>visible('.abele-debug-panel__add input'),'watch visible for its picture');
      watchField.closest('.abele-debug-panel__group').scrollIntoView({block:'center'});
      const stopBox=visible('[aria-label="Stop (Shift+F5)"]').getBoundingClientRect(),barBox=visible('.abele-debug-panel__toolbar').getBoundingClientRect();
      if(stopBox.right>barBox.right+1||stopBox.bottom>barBox.bottom+1||stopBox.top<0||stopBox.bottom>innerHeight)throw Error('Stop is outside the visible debugger toolbar');
      if(binding.controller.session.watches.find(w=>w.expression==='1 < 2 && "a" < "b"')?.stale)throw Error('Fresh watch is labelled as an old value');
      await shot(${JSON.stringify(name)}+'-watch');
      const evaluatedScope=binding.controller.session.variables.find(value=>value.handle);
      if(!evaluatedScope)throw Error('Watch left no current scope handle');
      await binding.controller.inspect(evaluatedScope.handle);
      await until(()=>binding.controller.session.variables.some(value=>value.children?.length),'scope expands after watch evaluation');
      const snapshot=binding.controller.snapshot;
      const result={conversation:snapshot.target.conversation_id,chats:chats.tabOrder.value.filter(id=>id.startsWith('node:')).length,sessions:(await client.listSessions()).length};
      await binding.controller.command('stop');
      await binding.rerun();
      await until(()=>api.DebuggerService.instance.active.value!==binding&&api.DebuggerService.instance.active.value?.controller.session.status==='paused','folder restart after exit',500);
      const restarted=api.DebuggerService.instance.active.value;
      if(binding.controller.session.status!=='exited')throw Error('Restart replaced the ended session observation');
      if(restarted.controller.snapshot.target.conversation_id!==null)throw Error('Restart acquired a chat owner');
      await restarted.controller.command('stop');
      return result;
    })()`)
      expect(result).toEqual({ conversation: null, chats: 0, sessions: 0 })
    }
    try {
      if (device === 'desktop') await probe('folder-desktop')
      else
        await withEmulatedPhone(async () => {
          openChat()
          await probe('folder-phone')
        })
    } finally {
      openChat()
    }
  },
  300000
)

it('persists an automatically generated node title in the tab and node session list', async () => {
  const probe = async (name: string) => {
    const result = await inAppLong<{ title: string; reopened: string }>(`(async()=>{${prelude}
      const registration=${JSON.stringify(registration)},client=nodes.connection(registration).client;
      const model=api.NodePathService.getInstance().model(registration);await model.refresh();
      const target=model.targets.value.find(t=>t.projectId===${JSON.stringify(folder.projectId)});
      const wire=target.kind==='worktree'?{kind:'worktree',worktree_id:target.id}:{kind:'workspace',workspace_id:target.id};
      await client.nodePath.execution({project_id:target.projectId,target:wire,enabled:true},crypto.randomUUID());
      const helper=chats.getAuxiliaryModelConfig,fetch=window.fetch;
      const fake='http://sample-title-helper.invalid/v1';
      const nl=String.fromCharCode(10);
      window.fetch=async(url,init)=>String(url).startsWith(fake)
        ?new Response('data: '+JSON.stringify({choices:[{delta:{content:'Sample refactoring'},finish_reason:null}]})+nl+nl+'data: [DONE]'+nl+nl,{headers:{'Content-Type':'text/event-stream'}})
        :fetch(url,init);
      chats.getAuxiliaryModelConfig=()=>({id:'sample-helper',name:'Sample',baseUrl:fake,apiKey:'',contextWindow:1000,maxTokens:100,supportsReasoning:false});
      let session,tab;
      try {
        session=await client.nodePath.createSession({title:'New chat',provider:'fake',target:wire},crypto.randomUUID());
        const reference={kind:'node-session',registrationId:registration,nodeId:nodes.nodes.value.find(n=>n.id===registration).expectedNodeId,sessionId:session.session_id,title:'New chat'};
        tab='node:'+registration+':'+session.session_id;
        await chats.openNodeSession(reference);await chats.revealSidebar({focus:false});
        const presenter=chats.getNodeSession(tab);
        await presenter.send('Refactor the sample',[{kind:'chunk',text:'The sample is refactored.'}]);
        await until(()=>presenter.label.value==='Sample refactoring','automatic node title',500);
        await shot(${JSON.stringify('node-automatic-title-' + name + '-tab')});
        chats.closeTab(tab);await chats.openNodeSession(reference);
        const reopened=chats.getNodeSession(tab).label.value;
        await model.refresh();await model.selectTarget(target);model.panelMode.value='sessions';
        const leaf=app.workspace.getLeavesOfType('abele-node-sidebar')[0]??app.workspace.getLeftLeaf(false);
        await leaf.setViewState({type:'abele-node-sidebar',active:true,state:{registrationId:registration}});
        await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.expand();
        await until(()=>document.querySelector('.abele-node-panel')?.textContent.includes('Sample refactoring'),'named node list');
        await shot(${JSON.stringify('node-automatic-title-' + name + '-list')});
        return {title:(await client.getSession(session.session_id)).title,reopened};
      } finally {
        window.fetch=fetch;chats.getAuxiliaryModelConfig=helper;
        if(tab)chats.closeTab(tab);if(session)await client.deleteSession(session.session_id);
      }
    })()`)
    expect(result).toEqual({ title: 'Sample refactoring', reopened: 'Sample refactoring' })
  }
  try {
    await probe('desktop')
    await withEmulatedPhone(async () => {
      openChat()
      await probe('phone')
    })
  } finally {
    openChat()
  }
}, 240000)

it.each(['desktop', 'phone'])(
  'revalidates an edited program before hitting its new source on %s',
  async (device) => {
    const original =
      'let sample = 0\nsetInterval(() => {\n  sample += 1\n  console.log(sample)\n}, 100)\n'
    writeFileSync(join(repo, 'src/edited.cjs'), original)
    openChat()
    const probe = async () =>
      inAppLong(`(async()=>{${prelude}
    ${RUN('src/edited.cjs')}
    const service=api.DebuggerService.instance;
    let binding=service.active.value;
    try {
      await binding.controller.command('continue');
      require('fs').writeFileSync(${JSON.stringify(join(repo, 'src/edited.cjs'))},'// sample edit'+String.fromCharCode(10)+${JSON.stringify(original)});
      const leaf=app.workspace.getLeavesOfType('abele-node-file').find(leaf=>leaf.view.getState().path==='src/edited.cjs');
      if(!leaf)throw Error('Edited source leaf is missing');
      await leaf.setViewState({type:'empty',active:true});
      await leaf.setViewState({type:'abele-node-file',active:true,state:{kind:'file',target:${JSON.stringify(folder)},path:'src/edited.cjs'}});
      await until(()=>leaf.containerEl.textContent.includes('sample edit'),'edited bytes loaded');
      const admission=()=>leaf.containerEl.querySelector('.abele-node-main_file > .setting-item-description[role="status"]');
      await until(()=>admission()?.textContent.includes('changed'),'changed source refused');
      const notice=admission(),card=leaf.containerEl.querySelector('.abele-file-view');
      if(notice.scrollHeight>notice.clientHeight+1||notice.getBoundingClientRect().bottom>card.getBoundingClientRect().top+1)throw Error('Source notice is clipped or overlaps the file');
      const revision=binding.controller.snapshot.breakpoint_revision;
      press(await until(()=>marginAt(4,leaf.containerEl),'pending margin on refused source'));
      await until(()=>service.pendingBreakpoints(${JSON.stringify(folder)},'src/edited.cjs').includes(4),'pending breakpoint retained');
      if(binding.controller.snapshot.breakpoint_revision!==revision)throw Error('Refused source changed live breakpoints');
      if(!leaf.containerEl.querySelector('.abele-breakpoint-mark_pending'))throw Error('Pending breakpoint is not visible');
      app.workspace.rightSplit.collapse();
      await shot('edited-source-${device}-refused');
      const previousSession=binding.sessionId;
      await binding.controller.command('stop');
      await binding.rerun();
      await until(()=>service.active.value?.sessionId&&service.active.value.sessionId!==previousSession&&service.active.value.controller.session.status==='paused','edited program restarted');
      binding=service.active.value;
      await app.workspace.revealLeaf(leaf);
      await until(()=>binding.controller.session.breakpoints.some(point=>point.line===4&&point.state==='set'),'edited breakpoint set');
      await until(()=>leaf.containerEl.querySelector('.abele-breakpoint-mark_set'),'applied breakpoint visible after restart');
      if(service.pendingBreakpoints(${JSON.stringify(folder)},'src/edited.cjs').includes(4))throw Error('Applied breakpoint remains locally pending');
      await binding.controller.command('continue');
      await until(()=>binding.controller.session.status==='paused'&&binding.controller.session.frames.some(frame=>frame.file==='src/edited.cjs'&&frame.line===4),'edited breakpoint hit');
      service.reveal(binding,'src/edited.cjs',4);
      await until(()=>leaf.containerEl.querySelector('.abele-debug-source__line_here'),'edited throwing line marked');
      await shot('edited-source-${device}-hit');
      return true;
    } finally { await binding.controller.command('stop'); }
  })()`)
    try {
      expect(
        device === 'phone'
          ? await withEmulatedPhone(async () => {
              openChat()
              return probe()
            })
          : await probe()
      ).toBe(true)
    } finally {
      openChat()
    }
  },
  300000
)

it('walks from source through stepping, recording, analysis, a crash, restart and reattach', async () => {
  const seen = await inAppLong<{
    values: number[]
    runId: string
    projectId: string
    stopped: boolean
    reattached: boolean
    failures: string[]
  }>(`(async()=>{${prelude}
    const failures=[];
    const visible=selector=>[...document.querySelectorAll(selector)].find(e=>e.offsetParent);
    const enabled=(label,scope='')=>{const e=visible(scope+' [aria-label="'+label+'"]');return e&&!e.disabled?e:null};
    const control=async (label,scope)=>press(await until(()=>enabled(label,scope),label+' available'));
    const paused=()=>visible('.abele-debug-panel_paused');
    const rowNamed=name=>[...document.querySelectorAll('.abele-debug-value_row')].find(r=>{const text=r.querySelector(':scope > .tree-item-self .abele-tree-item__text')?.textContent.trim();return text===name||(name==='Local'&&text?.startsWith('Local: '))});
    const expand=async name=>{
      await until(()=>enabled('Step over (F10)'),'variable controls ready');
      const row=await until(()=>rowNamed(name),'variable '+name);
      press(row.querySelector(':scope > .tree-item-self'));
      await until(()=>rowNamed(name)?.querySelector('.abele-debug-value_row'),'owner-inspected children of '+name);
      if(document.querySelector('.abele-debug-action_asked'))throw Error('Owner inspection asked for approval');
    };
    let source=(${createFixtureTab})(app.workspace);
    const sourceAt=async(line,name)=>{
      const expected=${JSON.stringify(JS.split('\n'))}[line-1].trim();
      await until(()=>[...document.querySelectorAll('.abele-node-debug-file .abele-debug-source__line_here')].some(e=>e.offsetParent&&(()=>{const line=e.cloneNode(true);line.querySelectorAll('.abele-debug-source__tail').forEach(t=>t.remove());return line.textContent.trim()===expected})()),'visible highlighted source at line '+line);
      source=app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().path==='src/journey.cjs');
      if(!source)throw Error('Source file not opened');
      await shot(name);
    };
    await source.setViewState({type:'abele-node-file',active:true,state:{kind:'file',target:${JSON.stringify(folder)},path:'src/journey.cjs'}});
    await until(()=>source.containerEl.textContent.includes('function calculate'),'source open');
    await shot('journey-source');
    ${RUN('src/journey.cjs', 'journey-start', 'Debug')}
    await until(()=>paused(),'initial stop');
    await api.DebuggerService.instance.active.value.controller.setExceptionFilters(['uncaught']);
    press(await until(()=>marginAt(6),'gutter of function call'));
    await until(()=>document.querySelectorAll('.abele-debug-panel .abele-breakpoint-mark').length,'breakpoint shown');
    await goOn();
    await until(()=>paused()&&document.querySelector('.abele-debug-panel__where')?.textContent.includes(':6'),'breakpoint hit');
    await shot('journey-breakpoint');
    const breakpointRow=()=>[...document.querySelectorAll('.abele-debug-panel .tree-item-self')].find(r=>r.querySelector('.abele-tree-item__text')?.textContent.trim()==='journey.cjs:6');
    // The breakpoint-list diamond opens a closed file; the row and stopped-location link reuse it.
    source.detach();
    press((await until(breakpointRow,'breakpoint row')).querySelector('.abele-breakpoint-mark'));
    await sourceAt(6,'journey-breakpoint-diamond-source');
    press(breakpointRow().querySelector('.abele-tree-item__text'));
    await sourceAt(6,'journey-breakpoint-row-source');
    press(document.querySelector('.abele-debug-panel__where'));
    await sourceAt(6,'journey-paused-location-source');
    await control('Step into (F11)');
    await until(()=>paused()&&document.querySelector('.abele-debug-panel__where')?.textContent.includes(':2'),'stepped into function');
    await control('Step over (F10)');
    await until(()=>paused()&&document.querySelector('.abele-debug-panel__where')?.textContent.includes(':3'),'stepped over object creation');
    await until(()=>enabled('Step over (F10)'),'frame controls ready');
    press(await until(()=>[...document.querySelectorAll('.abele-debug-panel .tree-item-self')].find(r=>r.querySelector('.abele-tree-item__text')?.textContent.includes('inspectItem')),'function frame'));
    // Keep exercising the rest of the journey when the neighbouring variables area fails;
    // the final assertion still fails the test with every retained error.
    try {
      await expand('Local');
      await expand('item');
      await expand('nested');
      await until(()=>document.querySelector('.abele-debug-panel')?.textContent.includes('sample-0'),'expanded object value');
    } catch(error) { failures.push('Variables: '+String(error)); }
    if(!document.querySelector('.abele-debug-panel')?.textContent.includes('inspectItem'))throw Error('Readable function name missing');
    await shot('journey-variables-stack');
    await control('Step out (Shift+F11)');
    await until(()=>paused()&&document.querySelector('.abele-debug-panel__where')?.textContent.includes(':7'),'stepped out');
    // Toggle the ordinary breakpoint off, then take the changing argument without stopping.
    const breakpoint=await until(()=>source.containerEl.querySelector('button.abele-debug-source__point[aria-label^="Stops here"]'),'existing breakpoint');
    press(breakpoint);
    await until(()=>marginAt(6,source.containerEl),'breakpoint removed');
    await app.workspace.revealLeaf(source);
    await recordPoint(6,['n'],source.containerEl);
    press((await until(breakpointRow,'record point listed')).querySelector('.abele-breakpoint-mark_record'));
    await sourceAt(6,'journey-record-list-diamond-source');
    await goOn();
    try {
      await until(()=>[...source.containerEl.querySelectorAll('.abele-debug-source__tail')].some(e=>/n\\s+\\d/.test(e.textContent)),'inline argument value',100);
    } catch(error) {
      const trace=api.DebuggerService.instance.active.value.trace;
      const runs=await trace.rpc.runs(trace.projectId);
      const recorded=await trace.rpc.run(trace.projectId,runs.runs[0].id,0,1);
      throw Error('Node recorded values: '+JSON.stringify(recorded.steps[0]?.values)+'; '+String(error));
    }
    await shot('journey-inline-values');
    const b=api.DebuggerService.instance.active.value;
    await until(()=>b.trace?.status?.recording?.steps>=3,'several recorded steps',100);
    const runId=b.trace.status.recording.run_id,projectId=b.trace.projectId;
    await api.openTraceRun({registrationId:${JSON.stringify(registration)},projectId,runId});
    const runLeaf=app.workspace.getLeavesOfType('abele-trace-run').find(l=>l.view.getState().runId===runId);
    const returnToRun=async()=>{await app.workspace.revealLeaf(runLeaf);app.workspace.setActiveLeaf(runLeaf,{focus:true});await until(()=>visible('.abele-trace-run'),'run visible');};
    const steps=()=>[...document.querySelectorAll('.abele-trace-run__steps > .abele-trace-run__step')];
    await until(()=>steps().length>=3,'recorded steps');
    const values=[];
    for(const row of steps().slice(0,3)){
      press(row.querySelector('.tree-item-self'));
      // Picking a row inspects it in place; only the detail's source link leaves the run.
      await until(()=>row.querySelector('.tree-item-self.is-active')&&visible('.abele-trace-run')&&visible('.abele-trace-step'),'recorded detail in run');
      const value=await until(()=>[...document.querySelectorAll('.abele-trace-step .abele-trace-value')].find(e=>e.querySelector('.abele-tree-item__text')?.textContent.trim()==='n'),'recorded n');
      if(value.querySelector('.abele-trace-value__failed'))throw Error('Record capture failed: '+value.textContent);
      values.push(Number(value.querySelector('.abele-tree-item__note')?.textContent.trim()));
      press(await until(()=>visible('.abele-trace-step__source'),'step source link'));
      await sourceAt(6,'journey-step-row-source-'+(values.length-1));
      await returnToRun();
    }
    press(steps()[0].querySelector('.abele-trace-glyph'));
    await until(()=>steps()[0].querySelector('.tree-item-self.is-active')&&visible('.abele-trace-run')&&visible('.abele-trace-step'),'glyph inspects step in run');
    press(await until(()=>visible('.abele-trace-step__source'),'selected step source link'));
    await sourceAt(6,'journey-step-diamond-source');
    await returnToRun();
    press(document.querySelector('.abele-trace-step__head .abele-trace-glyph'));
    await sourceAt(6,'journey-detail-diamond-source');
    await returnToRun();
    press(document.querySelector('.abele-trace-step__title'));
    await sourceAt(6,'journey-detail-title-source');
    await returnToRun();
    press(document.querySelector('.abele-trace-step__place'));
    await sourceAt(6,'journey-step-location-source');
    await returnToRun();
    const search=document.querySelector('input[aria-label="Find in the steps"]');
    search.value='no-such-sample';search.dispatchEvent(new Event('input',{bubbles:true}));
    await until(()=>document.querySelector('.abele-trace-run')?.textContent.includes('No step matches.'),'search empty state');
    search.value='n';search.dispatchEvent(new Event('input',{bubbles:true}));
    await until(()=>steps().length>=3,'find by captured name');
    press(document.querySelector('[aria-label="Only what the record points took"]'));
    await until(()=>steps().length>=3,'record point filter');
    await shot('journey-run-values');
    await control('Back to debugger');
    await until(()=>visible('.abele-debug-panel'),'returned debugger');
    await shot('journey-back-debugger');
    await until(()=>paused()&&document.querySelector('.abele-debug-panel')?.textContent.includes('Synthetic calculation failure'),'paused exception visible',900);
    await until(()=>document.querySelector('.abele-debug-panel')?.textContent.includes('journey.cjs:7'),'exception source location');
    await until(()=>enabled('Continue (F5)'),'exception Continue enabled');
    document.querySelector('.abele-debug-panel__program').scrollIntoView({block:'center'});
    await wait(200);
    api.DebuggerService.instance.reveal(api.DebuggerService.instance.active.value,'src/journey.cjs',7);
    await sourceAt(7,'journey-exception');
    const restart=()=>enabled('Restart: the same program from its first line');
    if(paused())await control('Stop (Shift+F5)');
    await until(()=>visible('.abele-debug-panel_exited'),'program stopped');
    await shot('journey-stopped');
    press(await until(restart,'Restart after stop'));
    await until(()=>paused(),'restarted program held');
    await until(restart,'restart finished carrying points');
    await app.workspace.revealLeaf(source);
    // The record point travelled with Restart; replace it with an ordinary breakpoint.
    const record=source.containerEl.querySelector('button.abele-debug-source__point[aria-label^="Record point"]');
    if(!record)throw Error('Restart did not carry the record point');
    // The gutter-toggle branch removes a record point with a click; editing stays in its menu.
    press(record);
    // Removing the final capture can open its completed run. Check the source's own
    // gutter even when that tab is hidden, then bring it back for the next source action.
    await until(()=>marginAt(6,source.containerEl),'record point removed');
    await app.workspace.revealLeaf(source);
    if(document.querySelector('.abele-trace-point'))throw Error('Gutter click opened the point editor');
    await shot('journey-record-point-click-removed');
    press(marginAt(6,source.containerEl));
    await goOn();
    await until(()=>paused()&&document.querySelector('.abele-debug-panel__where')?.textContent.includes(':6'),'breakpoint hit after restart');
    await shot('journey-restarted-breakpoint');
    // Drop only this disposable node connection; recover through the visible retry action.
    const connection=nodes.connection(${JSON.stringify(registration)}),connect=connection.connect;
    // Hold automatic reconnects until the retry button is ready, then click in the same turn.
    connection.connect=async()=>{throw Error('Synthetic connection interruption')};
    try {
      await connection.refreshAuthorization();
      await until(()=>visible('.abele-debug-panel_lost'),'connection loss shown');
      const retry=await until(()=>enabled('Try to reconnect','.abele-debug-panel'),'Try to reconnect available');
      await shot('journey-disconnected');
      connection.connect=connect;
      press(retry);
    } finally { connection.connect=connect; }
    await until(()=>paused(),'reconnected to the held program');
    await shot('journey-reconnected');
    await control('Stop (Shift+F5)');
    await until(()=>visible('.abele-debug-panel_exited'),'restarted program stopped');
    // Attach, detach, then choose the still-running process again from the debugger toolbar.
    await chats.revealSidebar({focus:false});
    press(await until(()=>visible('.abele-node-chat [aria-label="More chat actions"]'),'visible chat menu for attach'));
    press(await until(()=>item('Attach to a running program'),'attach menu'));
    const pickAttached=async()=>press(await until(()=>[...document.querySelectorAll('.prompt .suggestion-item')].find(e=>e.textContent.includes(${JSON.stringify(join(repo, 'src/attached.cjs'))})),'waiting synthetic program'));
    await pickAttached();
    await until(()=>enabled('Detach (Shift+F5): the program runs on'),'attached debugger');
    await control('Detach (Shift+F5): the program runs on');
    await until(()=>visible('.abele-debug-panel [role="status"][aria-label^="Detached"]'),'detached program');
    await shot('journey-detached');
    await control('Attach to a running program');
    await pickAttached();
    await until(()=>enabled('Detach (Shift+F5): the program runs on'),'reattached debugger');
    await shot('journey-reattached');
    await control('Detach (Shift+F5): the program runs on');
    return {values,runId,projectId,stopped:true,reattached:true,failures}
  })()`)
  expect(seen.values).toEqual([1, 2, 3])
  expect(seen.stopped).toBe(true)
  expect(seen.reattached).toBe(true)
  // Exercise the actual agent tool formatter over the same node data, with no live provider.
  const timeline = evalAsync<AgentToolResult>(
    `window.__abeleTest.readAgentTraceTimeline(${JSON.stringify(seen.runId)})`
  )
  const text = timeline.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n')
  for (const value of seen.values) expect(text).toContain(`n=${value} [`)
  expect(seen.failures).toEqual([])
}, 180000)

it('on a phone: breakpoint navigation uncovers the source and highlights its line', async () => {
  await withEmulatedPhone(async () => {
    openChat()
    const result = await inAppLong<{
      highlighted: boolean
      drawersClosed: boolean
    }>(`(async()=>{${prelude}
      try {
        ${RUN('src/journey.cjs', 'journey-phone', 'Debug')}
        await until(()=>document.querySelector('.abele-debug-panel_paused'),'program held');
        const source=app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().path==='src/journey.cjs');
        await app.workspace.revealLeaf(source);
        app.workspace.rightSplit.collapse();
        press(await until(()=>marginAt(6),'source gutter'));
        const row=()=>[...document.querySelectorAll('.abele-debug-panel .tree-item-self')].find(r=>r.querySelector('.abele-tree-item__text')?.textContent.trim()==='journey.cjs:6');
        await until(row,'breakpoint listed');
        await wait(500);
        const debug=app.workspace.getLeavesOfType('abele-debug-view')[0];
        await app.workspace.revealLeaf(debug);
        app.workspace.rightSplit.expand();
        // Establish the drawer's final open state before navigating away. A transient
        // collapsed flag during setup is not proof that the source closed the drawer.
        await (${settledGeometry.toString()})(
          ()=>({open:!app.workspace.rightSplit.collapsed,transform:app.workspace.rightSplit.containerEl.style.transform}),
          ()=>wait(50),Date.now,10000,400,s=>s.open&&(!s.transform||s.transform==='none')
        );
        await shot('journey-phone-breakpoint-list');
        press(row().querySelector('.abele-breakpoint-mark'));
        const highlighted=await until(()=>[...document.querySelectorAll('.abele-debug-source__line_here')].some(e=>e.offsetParent&&e.textContent.trim()==='const item = inspectItem(n)'),'source line visible');
        // Highlighting precedes the asynchronous leaf reveal. Collapsed drawers alone can
        // describe the old layout while that reveal is still activating the source.
        await until(()=>app.workspace.activeLeaf===source&&app.workspace.leftSplit.collapsed&&app.workspace.rightSplit.collapsed,'source active and drawers closed');
        await shot('journey-phone-breakpoint-source');
        const persisted=!!highlighted&&[...document.querySelectorAll('.abele-debug-source__line_here')].some(e=>e.offsetParent&&e.textContent.trim()==='const item = inspectItem(n)');if(!persisted)throw Error('Source highlight did not persist; '+debugState());return {highlighted:persisted,drawersClosed:app.workspace.leftSplit.collapsed&&app.workspace.rightSplit.collapsed};
      } finally {
        const stop=document.querySelector('.abele-debug-panel [aria-label="Stop (Shift+F5)"]');
        if(stop&&!stop.disabled){press(stop);await until(()=>document.querySelector('.abele-debug-panel_exited'),'program stopped');}
        for(const type of ['abele-node-file','abele-debug-view','abele-trace-run','abele-trace-value'])for(const leaf of app.workspace.getLeavesOfType(type))leaf.detach();
        await app.workspace.requestSaveLayout.run();
      }
    })()`)
    expect(result).toEqual({ highlighted: true, drawersClosed: true })
  })
}, 180000)

it.each(['desktop', 'phone'])(
  'admits a later-opened source and explains an unmapped file on %s',
  async (device) => {
    const probe = async () => {
      openChat()
      const result = await inAppLong<{
        supported: boolean
        margin: boolean
        refusal: string
      }>(`(async()=>{${prelude}
      try {
        ${RUN('src/journey.cjs')}
        const binding=api.DebuggerService.instance.active.value;
        const supported=binding.connection.client.channel?.channel?.welcome?.methods?.includes('debugger.v1.addSources')===true;
        const open=async path=>{
          const leaf=(${createFixtureTab})(app.workspace);
          await leaf.setViewState({type:'abele-node-file',active:true,state:{kind:'file',target:${JSON.stringify(folder)},path}});
          await app.workspace.revealLeaf(leaf);app.workspace.setActiveLeaf(leaf,{focus:true});
          app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();
          return leaf;
        };
        const later=await open('src/later.cjs');
        if(!supported){
          await until(()=>later.containerEl.textContent.includes('Update the node to set breakpoints'),'old node explanation');
          await shot('admission-${device}-update-node');
          return {supported:false,margin:false,refusal:'update node'};
        }
        await until(()=>api.DebuggerService.instance.debugFor(${JSON.stringify(folder)},'src/later.cjs')&&later.containerEl.querySelector('.abele-debug-source__point'),'later source admitted with margin');
        await shot('admission-${device}-later-source');
        const refused=await open('src/unmapped.ts');
        await until(()=>refused.containerEl.querySelector('.abele-node-main_file > .setting-item-description[role="status"]')?.textContent.includes('Breakpoints stay pending'),'unmapped TypeScript explanation');
        if(api.DebuggerService.instance.debugFor(${JSON.stringify(folder)},'src/unmapped.ts'))throw Error('Unmapped source was admitted');
        const revision=binding.controller.snapshot.breakpoint_revision;
        press(await until(()=>marginAt(1,refused.containerEl),'unmapped pending gutter'));
        await until(()=>refused.containerEl.querySelector('.abele-breakpoint-mark_pending')&&api.DebuggerService.instance.pendingBreakpoints(${JSON.stringify(folder)},'src/unmapped.ts').includes(1),'unmapped pending breakpoint');
        if(binding.controller.snapshot.breakpoint_revision!==revision)throw Error('Unmapped source changed live breakpoints');
        await shot('admission-${device}-unmapped-source');
        return {supported:true,margin:!!later.containerEl.querySelector('.abele-debug-source__point'),refusal:refused.containerEl.textContent};
      } finally {
        const binding=api.DebuggerService.instance.active.value;
        if(binding?.controller.current&&binding.controller.session.status!=='exited')await binding.controller.command('stop');
        for(const type of ['abele-node-file','abele-debug-view','abele-trace-run','abele-trace-value'])for(const leaf of app.workspace.getLeavesOfType(type))leaf.detach();
      }
    })()`)
      if (result.supported) {
        expect(result.margin).toBe(true)
        expect(result.refusal).toContain('Breakpoints stay pending')
      } else {
        expect(result.refusal).toBe('update node')
        console.log(
          'Source admission unavailable on installed node; verified update-node fallback only'
        )
      }
    }
    if (device === 'phone') await withEmulatedPhone(probe)
    else await probe()
  },
  180000
)

it.each(['desktop', 'phone'] as const)(
  'keeps repository blame and symbol menus while debugging on %s',
  async (device) => {
    const gitPath = join(dir, 'sample-git-project-' + device)
    mkdirSync(join(gitPath, 'src'), { recursive: true })
    writeFileSync(join(gitPath, 'src/app.cjs'), JS + "\nrequire('./ignored.cjs')\n")
    writeFileSync(join(gitPath, '.gitignore'), 'src/ignored.cjs\n')
    writeFileSync(join(gitPath, 'src/ignored.cjs'), 'debugger;\nmodule.exports = 7\n')
    const git = (...args: string[]) => {
      const result = spawnSync(
        '/usr/bin/git',
        ['-C', gitPath, '-c', 'core.hooksPath=/dev/null', ...args],
        { encoding: 'utf8' }
      )
      if (result.status !== 0) throw Error(result.stderr)
    }
    git('init', '--initial-branch=main')
    git('add', '.')
    git(
      '-c',
      'user.name=Sample',
      '-c',
      'user.email=sample@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'Add sample program'
    )
    const probe = async () => {
      openChat()
      const result = await inAppLong<{
        blame: boolean
        symbols: boolean
        ignored: boolean
        ignoredSupported: boolean
      }>(`(async()=>{${prelude}
      const registration=${JSON.stringify(registration)},client=nodes.connection(registration).client;
      const visible=selector=>[...document.querySelectorAll(selector)].find(el=>el.offsetParent);
      if(!await client.store.transaction(state=>state.installation_id))throw Error('Authenticated installation identity is missing');
      const project=await client.registerProject(${JSON.stringify(gitPath)},'trusted');
      let binding;
      try {
        const trees=await client.repository.worktrees({project_id:project.project_id}),root=trees.entries.find(t=>t.kind==='root');
        await client.nodePath.execution({project_id:project.project_id,target:{kind:'worktree',worktree_id:root.worktree_id},enabled:true},crypto.randomUUID());
        await api.openNodeRepository(registration,project.project_id,root.worktree_id);
        const model=api.NodePathService.getInstance().model(registration);model.panelMode.value='files';
        press(await until(()=>visible('.abele-node-sidebar [data-path="src"]'),'git source folder'));
        press(await until(()=>visible('.abele-node-sidebar [data-path="src/app.cjs"]'),'git program'));
        await until(()=>visible('.abele-file-view'),'git file open');
        app.commands.executeCommandById('abele:node-folder-debug-run');
        const input=await until(()=>document.querySelector('.prompt input'),'program picker');input.value='src/app.cjs';input.dispatchEvent(new Event('input',{bubbles:true}));
        press(await until(()=>[...document.querySelectorAll('.suggestion-item')].find(el=>el.querySelector('.suggestion-title')?.textContent.trim()==='src/app.cjs'),'git program choice'));
        await until(()=>document.querySelector('.modal.abele-modal'),'launch dialog');
        const stop=document.querySelector('.modal.abele-modal [aria-label="Stop at start"]');if(stop?.getAttribute('aria-checked')==='false')press(stop);
        const previousBinding=api.DebuggerService.instance.active.value;
        press(await until(()=>[...document.querySelectorAll('.modal.abele-modal button')].find(el=>el.textContent.trim()==='Run a program'),'launch git program'));
        await until(()=>!document.querySelector('.modal.abele-modal'),'git launch completed',500);
        await until(()=>api.DebuggerService.instance.active.value!==previousBinding&&api.DebuggerService.instance.active.value?.controller.session.status==='paused','git program paused',500);
        binding=api.DebuggerService.instance.active.value;
        const leaf=await until(()=>app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().target?.projectId===project.project_id&&l.view.getState().path==='src/app.cjs'&&l.containerEl.querySelector('.abele-debug-source__point')),'debug git source');
        await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.collapse();app.workspace.rightSplit.collapse();
        const toggle=await until(()=>leaf.view.contentEl.querySelector('[aria-label="Toggle line blame"]'),'debug source blame control');
        toggle.click();try{await until(()=>{const error=leaf.view.contentEl.querySelector('[role="alert"]');if(error)throw Error('Debug blame: '+error.textContent);return leaf.view.contentEl.querySelector('.abele-github-blame-range')},'debug source blame range')}catch(error){let fresh;try{const observed=await client.repository.observe({worktree_id:root.worktree_id});const result=await client.repository.blame({worktree_id:root.worktree_id,revision:observed.revision,path:'src/app.cjs',start:1,count:1500});fresh={entries:result.entries.length}}catch(failure){fresh=String(failure)}throw Error(String(error)+' fresh blame: '+JSON.stringify(fresh))};
        await shot('git-${device}-debug-blame');
        toggle.click();await until(()=>!leaf.view.contentEl.querySelector('.abele-github-blame-range'),'blame hidden');
        const symbol=await until(()=>[...leaf.view.contentEl.querySelectorAll('.cm-line span')].find(el=>el.textContent==='inspectItem'),'source symbol'),rect=symbol.getBoundingClientRect();
        symbol.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2}));
        await until(()=>[...document.querySelectorAll('.menu-item-title')].some(el=>el.textContent.includes('Find references to inspectItem')),'debug symbol menu');
        await shot('git-${device}-debug-symbol-menu');
        document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
        const observed=await client.repository.observe({worktree_id:root.worktree_id});
        const ignoredSupported=await client.request('repository.v1.blob',{worktree_id:root.worktree_id,revision:observed.revision,path:'src/ignored.cjs',include_ignored:true}).then(()=>true,error=>{if(error.code==='invalid_params')return false;throw error});
        if(!ignoredSupported)return {blame:true,symbols:true,ignored:false,ignoredSupported:false};
        const target=leaf.view.getState().target,ignored=(${createFixtureTab})(app.workspace);
        await ignored.setViewState({type:'abele-node-file',active:true,state:{kind:'file',target,path:'src/ignored.cjs'}});
        await until(()=>ignored.containerEl.textContent.includes('module.exports = 7'),'ignored file opened by path');
        await shot('git-${device}-ignored-path');ignored.detach();
        await binding.controller.command('continue');
        await until(()=>binding.controller.session.status==='paused'&&binding.controller.session.frames.some(f=>f.file==='src/ignored.cjs'),'stop in ignored source');
        const stopped=await until(()=>app.workspace.getLeavesOfType('abele-node-file').find(l=>l.view.getState().path==='src/ignored.cjs'&&l.containerEl.querySelector('.abele-debug-source')),'ignored debugger source opened');
        await app.workspace.revealLeaf(stopped);app.workspace.rightSplit.collapse();
        await until(()=>stopped.containerEl.textContent.includes('module.exports = 7'),'ignored debugger source readable');
        await shot('git-${device}-ignored-stop');
        return {blame:true,symbols:true,ignored:true,ignoredSupported:true};
      } finally {
        if(binding?.controller.current&&binding.controller.session.status!=='exited')await binding.controller.command('stop');
        for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.view.getState().target?.projectId===project.project_id)leaf.detach();
        await client.removeProject(project.project_id);
        const model=api.NodePathService.getInstance().model(registration);await model.refresh();
        const previous=model.targets.value.find(t=>t.projectId===${JSON.stringify(folder.projectId)});if(previous)await model.selectTarget(previous);
      }
    })()`)
      expect(result.blame).toBe(true)
      expect(result.symbols).toBe(true)
      if (!result.ignoredSupported)
        console.warn('SKIP ignored-source open/stop assertions: the node rejects include_ignored')
      expect(result.ignored).toBe(result.ignoredSupported)
    }
    if (device === 'phone') await withEmulatedPhone(probe)
    else await probe()
  },
  180000
)

it('shows disabled debugger actions with the debugger off on desktop and phone', async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise<void>((resolve) => child!.once('exit', () => resolve()))
    child.kill('SIGTERM')
    await stopped
  }
  child = spawn(
    process.execPath,
    [
      process.env.ABELE_NODE_CLI!,
      'start',
      '--state-dir',
      resolve(dir, 'state'),
      '--port',
      String(port),
      '--claude-path',
      resolve('tests/fixtures/nodeClaude.mjs'),
      '--json',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let output = '',
    errors = ''
  child.stdout!.on('data', (chunk) => {
    output += chunk
  })
  child.stderr!.on('data', (chunk) => {
    errors += chunk
  })
  for (let attempt = 0; !output.includes('"listening"'); attempt++) {
    if (attempt > 500 || child.exitCode !== null) throw Error(errors || 'Daemon startup deadline')
    await wait(20)
  }
  const capture = async (name: string) => {
    const result = await inAppLong<{ actions: number; disabled: boolean }>(`(async()=>{${prelude}
      const registration=${JSON.stringify(registration)};
      for(const id of [...chats.tabOrder.value].filter(id=>id.startsWith('node:')))await chats.closeTab(id);
      app.workspace.rightSplit.collapse();
      await nodes.connection(registration).connect();
      const model=api.NodePathService.getInstance().model(registration);await model.refresh();
      if(!model.current.value)await model.selectTarget(model.targets.value[0]);
      const leaf=app.workspace.getLeavesOfType('abele-node-sidebar')[0]??app.workspace.getLeftLeaf(false);
      await leaf.setViewState({type:'abele-node-sidebar',active:true,state:{registrationId:registration}});
      await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.expand();
      press(await until(()=>[...document.querySelectorAll('.abele-node-place [aria-label^="What can be done"]')].find(el=>el.offsetParent),'node menu'));
      await until(()=>[...document.querySelectorAll('.menu-item-title')].some(el=>el.textContent.includes('The debugger is off on this node')),'disabled reason');
      const rows=[...document.querySelectorAll('.menu-item')].filter(el=>el.querySelector('.menu-item-title')?.textContent.includes('The debugger is off on this node'));
      await shot(${JSON.stringify(name)});
      const result={actions:rows.length,disabled:rows.every(el=>el.classList.contains('is-disabled'))};
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
      return result;
    })()`)
    expect(result).toEqual({ actions: 3, disabled: true })
  }
  await capture('folder-desktop-disabled')
  await withEmulatedPhone(() => capture('folder-phone-disabled'))
}, 120000)
