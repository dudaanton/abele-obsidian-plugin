import { expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startPairedNode, PAIRED_PRELUDE } from './helpers/pairedNode'
import { evalJson, evalLong, evalRaw, reloadApp, phoneEntry } from './helpers/obsidianCli'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { waitForPairedConnection } from './helpers/waitForPairedConnection'

targets('desktop')
const shots = shotDir('abele-node-lsp-hover')

it('returns real TypeScript hover documentation and a root-local dependency declaration', async () => {
  const node = await startPairedNode()
  try {
    const project = join(dirname(node.state), 'sample-typescript-project')
    mkdirSync(join(project, 'node_modules/sample-types'), { recursive: true })
    writeFileSync(join(project, 'package.json'), '{"name":"sample-project","private":true}')
    writeFileSync(join(project, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')
    writeFileSync(
      join(project, 'node_modules/sample-types/package.json'),
      '{"name":"sample-types","types":"index.d.ts"}'
    )
    writeFileSync(
      join(project, 'node_modules/sample-types/index.d.ts'),
      '/** Sample dependency documentation. */\nexport declare const sample: number\n' +
        '/** Registers a handler for the selected lifecycle stage.\n * @param stage The stage to observe.\n * @param handler Receives the request and response.\n * Use `register` to attach handlers.\n */\n' +
        'export declare function register<Context extends { request: { headers: Record<string, string>; body: unknown }; response: { status: number; send(value: unknown): void } }>(stage: "beforeRequest", handler: (this: Context, request: Context["request"], response: Context["response"]) => Promise<void>): void\n' +
        'export declare function register(stage: "afterResponse", handler: () => void): void\n'
    )
    const source =
      "import { sample, register } from 'sample-types'\nexport const value = sample\nregister('beforeRequest', async function (request, response) {})\nconst broken: string = 42\n"
    writeFileSync(join(project, 'sample.ts'), source)
    const git = (...args: string[]) =>
      promisify(execFile)('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: project,
      })
    await git('init', '--initial-branch=main')
    await git(
      '-c',
      'user.name=Sample',
      '-c',
      'user.email=sample@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--allow-empty',
      '-m',
      'initial'
    )
    const base = (await git('rev-parse', 'HEAD')).stdout.trim()
    await git('-c', 'core.excludesFile=/dev/null', 'add', '.')
    await git(
      '-c',
      'user.name=Sample',
      '-c',
      'user.email=sample@example.invalid',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'sample'
    )
    const result = JSON.parse(
      await evalLong(
        `(async()=>{
      ${PAIRED_PRELUDE}
      const client=nodes.connection(${JSON.stringify(node.registration)}).client;
      const project=await client.registerProject(${JSON.stringify(project)},'trusted');
      const job=await client.createWorkspace(project.project_id);
      for(let i=0;i<400;i++) {
        const state=await client.getJob(job.job_id);
        if(state.state==='succeeded')break;
        if(state.state==='failed')throw Error('TypeScript workspace failed');
        await wait(50);
      }
      const workspace=(await client.listWorkspaces(project.project_id))[0];
      const root={workspace_id:workspace.workspace_id};
      await client.lsp.install(['typescript']);
      const opened=await client.lsp.open(root,'sample.ts',${JSON.stringify(source)});
      const hoverRequests=[];
      const originalHover=client.lsp.hover;
      client.lsp.hover=async function(...args) {
        const request={position:args[2],state:'pending'};hoverRequests.push(request);
        try {const response=await originalHover.apply(this,args);request.state='answered';request.text=response.text;return response}
        catch(error){request.state='failed';request.error=String(error.message||error);throw error}
      };
      try {
        let hover;
        for(let i=0;i<40;i++) {
          hover=await client.lsp.hover(root,'sample.ts',{line:1,character:22});
          if(hover.text.includes('Sample dependency documentation.'))break;
          await wait(100);
        }
        const definitions=await client.lsp.definition(root,'sample.ts',{line:1,character:22});
        const catalog=await client.repository.worktrees({project_id:project.project_id});
        const worktree=catalog.entries.find(row=>row.workspace_id===workspace.workspace_id);
        if(!worktree)throw Error('Workspace worktree missing');
        await api.openDialog('node-lsp-live', {lspFile:{text:${JSON.stringify(source)},target:{kind:'workspace',id:workspace.workspace_id,projectId:project.project_id,registrationId:${JSON.stringify(node.registration)},nodeId:${JSON.stringify(node.node)}}}});
        await until(()=>document.querySelector('.abele-lsp-root .cm-content'),'Live language viewer');
        await until(()=>document.querySelector('.abele-lsp-error'),'Live diagnostic');
        if(document.querySelector('.modal.abele-modal').textContent.includes('Language server missing'))throw Error('Optional lint server hid TypeScript status');
        const point = (word, line) => {
          const content=document.querySelectorAll('.abele-lsp-root .cm-line')[line];
          const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
          for(let node;node=walker.nextNode();) {
            const at=node.textContent.indexOf(word); if(at<0)continue;
            const range=document.createRange();range.setStart(node,at+1);range.setEnd(node,at+2);
            const b=range.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2,target:node.parentElement};
          }
          throw Error('Symbol not drawn: '+word);
        };
        const web=require('@electron/remote').getCurrentWebContents();
        require('@electron/remote').getCurrentWindow().focus();web.focus();
        const inputTrace=[];
        const inputChecks=[];
        const variants=[];
        const trace=e=>{inputTrace.push({type:e.type,key:e.key,alt:e.altKey,ctrl:e.ctrlKey,trusted:e.isTrusted,target:e.target?.className});if(inputTrace.length>20)inputTrace.shift()};
        for(const type of ['keydown','keyup','mousemove'])document.addEventListener(type,trace,true);
        const move=(p,mod=false)=>web.sendInputEvent({type:'mouseMove',x:Math.round(p.x),y:Math.round(p.y),modifiers:mod?['control']:[]});
        const alt=down=>web.sendInputEvent({type:down?'keyDown':'keyUp',keyCode:'Alt',modifiers:down?['alt']:[]});
        const shot=async name=>{await wait(150);require('fs').writeFileSync(${JSON.stringify(shots)}+'/'+name+'.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG())};
        const originalTheme=document.body.classList.contains('theme-dark');
        try { for(const theme of ['light','dark']) {
          document.body.classList.toggle('theme-dark',theme==='dark');document.body.classList.toggle('theme-light',theme==='light');
          const long=point('register',2);move(long);
          await wait(600);
          if(document.querySelector('.abele-lsp-message'))throw Error('Plain hover exposed type');
          await shot(theme+'-plain');
          // Capturing the window can republish the host pointer outside the code surface.
          // Re-establish the stationary pointer before testing the native modifier key.
          move(long);await wait(150);
          alt(true);
          await until(()=>document.querySelector('.abele-lsp-message pre code'),'Modifier hover').catch(error=>{
            const cm=api.codeView(document.querySelector('.abele-lsp-root .cm-content'));
            const modifiers=cm.plugins.map(p=>p.value).filter(p=>p && 'active' in p && 'revision' in p).map(p=>({active:p.active,revision:p.revision,pointer:!!p.pointer}));
            throw Error(error.message+' '+JSON.stringify({inputTrace,hitTarget:document.elementFromPoint(long.x,long.y)?.outerHTML.slice(0,500),targetConnected:long.target.isConnected,modifiers,pointer:{x:long.x,y:long.y},currentSymbol:((p)=>({x:p.x,y:p.y}))(point('register',2)),position:cm.posAtCoords(long)}));
          });
          if(!inputTrace.some(e=>e.type==='keydown'&&e.key==='Alt'&&e.trusted))throw Error('Native Option keydown missing: '+JSON.stringify(inputTrace));
          inputChecks.push(theme+': trusted Option keydown over stationary symbol shows tooltip');
          await until(()=>document.querySelector('.abele-github-code__definition')?.textContent==='register','Option definition underline');
          await shot(theme+'-alt-underline');
          const popup=document.querySelector('.abele-lsp-message');
          if(popup.textContent.includes('\`\`\`') || !popup.querySelector('code span') || !popup.querySelector('.abele-lsp-documentation'))throw Error('Markdown hover not rendered');
          if(!popup.textContent.includes('overload'))throw Error('Overloaded signature missing');
          await shot(theme+'-overloaded');
          popup.scrollTop=popup.scrollHeight;
          const docs=popup.querySelector('.abele-lsp-documentation');
          const docsBox=docs.getBoundingClientRect(), popupBox=popup.getBoundingClientRect();
          if(docsBox.bottom>popupBox.bottom+1 || docsBox.top<popupBox.top)throw Error('Hover documentation cannot be scrolled into view');
          await shot(theme+'-overloaded-docs');
          alt(false);
          await until(()=>!document.querySelector('.abele-lsp-message'),'Modifier release');
          alt(true);await wait(50);
          const short=point('sample',1);
          web.sendInputEvent({type:'mouseMove',x:Math.round(short.x),y:Math.round(short.y),modifiers:['alt']});
          await until(()=>document.querySelector('.abele-lsp-message')?.textContent.includes('Sample dependency documentation.'),'Short hover');
          if(!inputTrace.some(e=>e.type==='mousemove'&&e.alt&&e.trusted))throw Error('Native Option mousemove missing: '+JSON.stringify(inputTrace));
          inputChecks.push(theme+': trusted Option mousemove shows tooltip');
          await shot(theme+'-short');
          alt(false);
          await until(()=>!document.querySelector('.abele-lsp-message'),'Alt release after move');
          inputTrace.length=0;
          move(short,true);
          await until(()=>document.querySelector('.abele-lsp-message pre code'),'Control hover').catch(error=>{
            const content = document.querySelector('.abele-lsp-root .cm-content');
            const cm = content && api.codeView(content);
            const hit = document.elementFromPoint(short.x,short.y);
            throw Error(error.message+' '+JSON.stringify({
              inputTrace, focused:document.hasFocus(),
              targetConnected:short.target.isConnected, hitEditor:content?.contains(hit),
              position:cm?.posAtCoords(short), pointer:{x:short.x,y:short.y},
              modifiers:cm?.plugins.map(p=>p.value).filter(p=>p && 'active' in p && 'revision' in p)
                .map(p=>({active:p.active,revision:p.revision,pointer:!!p.pointer}))
            }));
          });
          web.sendInputEvent({type:'keyUp',keyCode:'Control'});
          const problem=point('broken',3);move(problem);
          await until(()=>document.querySelector('.abele-lsp-problem'),'Plain diagnostic');
          if(document.querySelector('.abele-lsp-message pre'))throw Error('Diagnostic exposed type');
          await shot(theme+'-diagnostic');
          web.sendInputEvent({type:'mouseMove',x:1,y:1});
          await until(()=>!document.querySelector('.abele-lsp-message'),'Leave diagnostic');
        }
        const content=document.querySelector('.abele-lsp-root .cm-content');
        const originalTabIndex=content.getAttribute('tabindex');content.tabIndex=-1;
        const other=document.createElement('input');
        document.querySelector('.modal-content').appendChild(other);
        try { for(const variant of ['editor focus','other field focus','handled Option keydown','handled Option keyup','other field handles Option','Control hover','Command hover']) {
          const focus=variant.includes('other field')?other:content;
          focus.focus();
          if(document.activeElement!==focus)throw Error('Variant focus missing: '+variant);
          const key=variant==='Control hover'?'Control':variant==='Command hover'?'Meta':'Alt';
          const modifier=key==='Control'?'control':key==='Meta'?'meta':'alt';
          const press=down=>web.sendInputEvent({type:down?'keyDown':'keyUp',keyCode:key,modifiers:down?[modifier]:[]});
          const type=variant==='handled Option keyup'?'keyup':'keydown';
          let consumed=0;
          const consume=e=>{if(e.key==='Alt'){consumed++;e.stopPropagation()}};
          if(variant.includes('handle'))focus.addEventListener(type,consume);
          try {
            // A repeated move to identical coordinates may emit no native mousemove.
            // Establish a fresh editor pointer before the stationary-key scenario.
            move({x:1,y:1});
            inputTrace.length=0;
            require('@electron/remote').getCurrentWindow().focus();web.focus();
            move(point('sample',1));
            await until(()=>document.hasFocus() && inputTrace.some(e=>e.type==='mousemove'&&e.trusted) &&
              api.codeView(content).plugins.some(p=>p.value && 'active' in p.value && p.value.overEditor), 'Variant pointer: '+variant);
            if(document.activeElement!==focus)throw Error('Variant focus changed before key: '+variant);
            press(true);
            // A language response can arrive after a busy renderer's timer budget.
            await until(()=>document.querySelector('.abele-lsp-message pre code'),'Variant hover: '+variant).catch(error=>{
              const modifiers=api.codeView(content).plugins.map(p=>p.value).filter(p=>p && 'active' in p && 'revision' in p).map(p=>({active:p.active,revision:p.revision,pointer:p.overEditor}));
              throw Error(error.message+' '+JSON.stringify({inputTrace,modifiers,hoverRequests,focused:document.hasFocus(),analysis:document.querySelector('[data-lsp-analysis]')?.dataset.state}));
            });
            const shown=!!document.querySelector('.abele-lsp-message pre code');
            press(false);
            await until(()=>!document.querySelector('.abele-lsp-message'),'Variant modifier release: '+variant);
            const hidden=!document.querySelector('.abele-lsp-message');
            variants.push({variant,shown,hidden,consumed,events:inputTrace.filter(e=>e.type!=='mousemove')});
          } finally {
            focus.removeEventListener(type,consume);
            press(false);move({x:1,y:1});await wait(50);
          }
        }} finally {other.remove();if(originalTabIndex===null)content.removeAttribute('tabindex');else content.setAttribute('tabindex',originalTabIndex)}
        const symbol=point('sample',1);
        move(symbol);alt(true);
        await until(()=>document.querySelector('.abele-github-code__definition')?.textContent==='sample','Option click underline');
        const cm=api.codeView(content),selection=cm.state.selection;
        for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x:Math.round(symbol.x),y:Math.round(symbol.y),button:'left',clickCount:1,modifiers:['alt']});
        alt(false);
        await until(()=>Array.from(document.querySelectorAll('.cm-content')).some(el=>el.textContent.includes('export declare const sample')),'Option click definition');
        const destinations=app.workspace.getLeavesOfType('abele-node-file').filter(leaf=>leaf.view.getState().target?.registrationId===${JSON.stringify(node.registration)});
        if(destinations.length!==1||destinations[0].view.getState().path!=='node_modules/sample-types/index.d.ts')throw Error('Option click did not open exactly one definition tab');
        if(cm.state.selection!==selection)throw Error('Option click changed source selection');
        if(document.querySelector('.menu, .suggestion-container'))throw Error('Option click opened an extra menu');
        inputChecks.push('trusted Option click opens the definition without changing source selection');
        document.querySelector('[data-lsp-close]').click();
        await until(()=>!document.querySelector('[data-lsp-close]'),'Close file viewer');
        } finally {
          alt(false);
          for(const type of ['keydown','keyup','mousemove'])document.removeEventListener(type,trace,true);
          document.body.classList.toggle('theme-dark',originalTheme);document.body.classList.toggle('theme-light',!originalTheme);
          document.querySelector('[data-lsp-close]')?.click();
        }
        return JSON.stringify({opened,hover,definitions,inputChecks,variants,projectId:project.project_id,worktreeId:worktree.worktree_id});
      } finally { client.lsp.hover=originalHover;await client.lsp.close(root,'sample.ts'); }
    })()`,
        240000
      )
    ) as {
      projectId: string
      worktreeId: string
      opened: { servers: string[] }
      hover: { text: string }
      definitions: { path: string; range: { start: { line: number } } }[]
      inputChecks: string[]
      variants: {
        variant: string
        shown: boolean
        hidden: boolean
        consumed: number
        events: unknown[]
      }[]
    }
    const bounds = evalJson<number[]>(
      "require('@electron/remote').getCurrentWindow().getContentSize()"
    )
    try {
      for (const mobile of [false, true]) {
        // Changing emulation reloads the page, so no evalLong job may span this boundary.
        await reloadApp(mobile ? phoneEntry(390, 844) : 'app.emulateMobile(false)')
        await node.restoreTransport()
        if (!mobile)
          evalRaw(`require('@electron/remote').getCurrentWindow().setContentSize(1000,800)`)
        const checks = JSON.parse(
          await evalLong(
            `(async()=>{
          ${PAIRED_PRELUDE}
          const connection=nodes.connection(${JSON.stringify(node.registration)});
          await (${waitForPairedConnection.toString()})(connection);
          const mobile=${mobile};
          const inputChecks=[];
          const web=require('@electron/remote').getCurrentWebContents();
          const shot=async name=>{await wait(350);require('fs').writeFileSync(${JSON.stringify(shots)}+'/'+name+'.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG())};
          const point=(word,line)=>{
            const content=document.querySelectorAll('.abele-github-file.abele-lsp-root .cm-line')[line];
            const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
            for(let node;node=walker.nextNode();) {
              const at=node.textContent.indexOf(word);if(at<0)continue;
              const range=document.createRange();range.setStart(node,at+1);range.setEnd(node,at+2);
              const box=range.getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2,target:node.parentElement};
            }
            throw Error('Changes symbol not drawn: '+word);
          };
          try {
          await api.openDialog('node-lsp-live',{lspFile:{text:${JSON.stringify(source)},comparison:{base:${JSON.stringify(base)}},target:{kind:'worktree',id:${JSON.stringify(result.worktreeId)},projectId:${JSON.stringify(result.projectId)},registrationId:${JSON.stringify(node.registration)},nodeId:${JSON.stringify(node.node)}}}});
          await until(()=>{
            const error=document.querySelector('.modal.abele-modal [role="alert"]');
            if(error)throw Error('Changes fixture: '+error.textContent);
            return document.querySelector('.abele-github-file.abele-lsp-root .cm-content');
          },'Changes language viewer');
          await until(()=>document.querySelector('.abele-github-file [data-lsp-analysis]')?.dataset.state==='ready' || document.querySelector('.abele-github-file [data-lsp-analysis]')?.dataset.state==='degraded','Changes language analysis');
          await until(()=>document.querySelector('.abele-github-file [data-lsp-diagnostics]'),'Changes diagnostics loaded');
          await shot(mobile?'phone-changes':'desktop-changes');
          const symbol=point('sample',2);
          const editor=api.codeView(document.querySelector('.abele-github-file .cm-content'));
          const hit=editor.posAtCoords(symbol);
          const symbolLine=editor.state.doc.line(3);
          const symbolStart=symbolLine.from+symbolLine.text.indexOf('sample');
          if(hit===null || hit<symbolStart || hit>symbolStart+6)throw Error('Changes symbol coordinates do not hit sample');
          if(mobile) {
            const finger=new Touch({identifier:1,target:symbol.target,clientX:symbol.x,clientY:symbol.y});
            symbol.target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,touches:[finger],changedTouches:[finger]}));
            await until(()=>[...document.querySelectorAll('.menu-item-title')].some(el=>el.textContent.includes('Go to definition of sample')),'Changes sample long press');
            symbol.target.dispatchEvent(new TouchEvent('touchend',{bubbles:true,touches:[],changedTouches:[finger]}));
            await shot('phone-changes-definition-menu');
            [...document.querySelectorAll('.menu-item-title')].find(el=>el.textContent.includes('Go to definition of sample')).closest('.menu-item').click();
          } else {
            for(const type of ['mouseDown','mouseUp'])web.sendInputEvent({type,x:Math.round(symbol.x),y:Math.round(symbol.y),button:'left',clickCount:1,modifiers:['alt']});
          }
          await until(()=>app.workspace.getLeavesOfType('abele-node-file').some(leaf=>leaf.view.getState().target?.kind==='worktree' && leaf.view.getState().path==='node_modules/sample-types/index.d.ts'),'Changes definition destination');
          inputChecks.push(mobile?'changes long press opens definition':'changes Option click opens definition');
          for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.view.getState().target?.kind==='worktree')leaf.detach();
          document.querySelector('[data-lsp-close]').click();
          await until(()=>!document.querySelector('[data-lsp-close]'),'Close changes viewer');

            return JSON.stringify(inputChecks);
          } finally {
            for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.view.getState().target?.registrationId===${JSON.stringify(node.registration)})leaf.detach();
            document.querySelector('[data-lsp-close]')?.click();
          }
        })()`,
            120000
          )
        ) as string[]
        expect(checks).toContain(
          mobile ? 'changes long press opens definition' : 'changes Option click opens definition'
        )
        result.inputChecks.push(...checks)
      }
    } finally {
      evalRaw(
        `require('@electron/remote').getCurrentWindow().setContentSize(${bounds[0]},${bounds[1]})`
      )
      await reloadApp('app.emulateMobile(false)')
    }
    console.log('Native language hover checks:', result.inputChecks)
    console.log('Native language hover variants:', JSON.stringify(result.variants))
    for (const variant of result.variants) {
      if (variant.variant.includes('handle')) expect(variant.consumed).toBeGreaterThan(0)
      expect(variant.shown, variant.variant + ' shows tooltip').toBe(true)
      expect(variant.hidden, variant.variant + ' hides tooltip').toBe(true)
    }
    expect(result.opened.servers).toContain('typescript')
    expect(result.hover.text).toContain('number')
    expect(result.hover.text).toContain('Sample dependency documentation.')
    expect(result.definitions).toContainEqual(
      expect.objectContaining({
        path: 'node_modules/sample-types/index.d.ts',
        range: expect.objectContaining({ start: expect.objectContaining({ line: 1 }) }),
      })
    )
  } finally {
    try {
      await evalLong(
        `(()=>{for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.view.getState().target?.registrationId===${JSON.stringify(node.registration)})leaf.detach();return 'closed fixture definition tabs'})()`
      )
    } finally {
      await node.close()
    }
  }
}, 300000)
