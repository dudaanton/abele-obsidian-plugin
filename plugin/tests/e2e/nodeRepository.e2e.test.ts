import { modalDismiss } from './helpers/modalDismiss'
import { NODE_UI_PROBE } from '../helpers/nodeUiProbe'
import { expect, it } from 'vitest'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { evalLong, evalRaw } from './helpers/obsidianCli'
import { withEmulatedPhone } from './helpers/emulatedPhone'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { prepareMeasuredLayout } from './helpers/freshLayout'

targets('desktop')
const cli = process.env.ABELE_NODE_CLI
const draftText = 'export const value = 5\n' + '// Sample context line\n'.repeat(100)
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const SHOTS = shotDir('abele-node-repository')
// The files and the README of a node home span its whole width, as a GitHub home's main column does.
// On a desktop both sidebars fold away first, so the home is wide enough for side-by-side columns.
const homeFills = `const homeFills=async(root,shot,wide)=>{
  await until(()=>root.querySelector('.abele-github-folder__readme')?.textContent.includes('Sample repository'));
  const leaf=app.workspace.getLeavesOfType('abele-github').find(l=>l.view.containerEl.contains(root));
  if(!leaf)throw Error('Repository home has no owning leaf');
  const restore=await (${prepareMeasuredLayout.toString()})(app.workspace,{
    mode:wide?'desktop':'phone',leaf,minWidth:wide?760:300
  });
  try{
    await wait(300);
    const capture=await require('@electron/remote').getCurrentWebContents().capturePage();
    require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/'+shot,capture.toPNG());
    const width=root.getBoundingClientRect().width;
    for(const [name,el] of [['files',root.querySelector('.abele-github-folder__list')],['README',root.querySelector('.abele-github-folder__readme')]])
      if(Math.abs(el.getBoundingClientRect().width-width)>4)throw Error('Node home '+name+' does not fill the tab: '+el.getBoundingClientRect().width+' of '+width);
  }finally{await restore()}
};`
const prelude = `${NODE_UI_PROBE}const api=window.__abeleTest,nodes=api.NodeService.getInstance();const wait=ms=>new Promise(r=>setTimeout(r,ms));const until=async f=>{for(let i=0;i<200;i++){const value=f();if(value)return value;await wait(50)}throw Error('Repository UI did not settle: '+f.toString()+'; observed '+JSON.stringify(app.workspace.getLeavesOfType('abele-github').map(l=>({location:l.view.model?.sourceTarget?.location,visible:!!l.view.contentEl.getBoundingClientRect().width,text:l.view.contentEl.textContent.slice(0,2000)}))))};`
const committedBlame = `const committedBlame=async (node,project,workspace,shot)=>{
  const open=path=>api.openNodeRepository(node,project,workspace,{path});
  await open('history.ts');
  await until(()=>document.querySelector('.abele-github-blob')?.textContent.includes('third = 30'));
  const toggle=document.querySelector('[aria-label="Toggle line blame"]');
  if(toggle.getAttribute('aria-pressed')!=='true')toggle.click();
  await until(()=>{const names=[...document.querySelectorAll('.abele-github-blame-range__name')].map(e=>e.textContent.trim());return names.includes('Ivy')&&names.includes('Noah')});
  await wait(300);
  const rows=[...document.querySelectorAll('.abele-github-blame-range')];
  const dates=new Set();
  for(const row of rows){
    for(const selector of ['.abele-github-blame-range__name','.abele-github-blame-range__date']){
      const label=row.querySelector(selector);
      if(!label.textContent.trim()||label.scrollWidth>label.clientWidth+1)throw Error('Blame attribution clipped: '+label.outerHTML);
    }
    dates.add(row.querySelector('.abele-github-blame-range__date').textContent.trim());
    if(row.textContent.includes('Committed fixture details'))throw Error('Commit message is inline');
    if(!row.querySelector('button').getAttribute('aria-label')?.includes('Committed fixture details'))throw Error('Full commit message is missing from tooltip');
  }
  if(dates.size<2)throw Error('Blame dates are not distinct');
  const gutter=document.querySelector('.abele-github-blame');
  const edges=(el,margin=false)=>{const style=getComputedStyle(el);return ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth',...(margin?['marginLeft','marginRight']:[])].reduce((sum,key)=>sum+(parseFloat(style[key])||0),0)};
  // Include the CodeMirror gutterElement and marker host, not just the Vue range header.
  const natural=Math.max(...rows.map(row=>{let width=row.getBoundingClientRect().width;for(let el=row.parentElement;el&&el!==gutter;el=el.parentElement)width+=edges(el,true);return width}));
  const chrome=edges(gutter);
  const capture=await require('@electron/remote').getCurrentWebContents().capturePage();
  require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/'+shot,capture.toPNG());
  if(Math.abs(gutter.getBoundingClientRect().width-natural-chrome)>3)throw Error('Blame column does not fit its content: '+JSON.stringify({gutter:gutter.getBoundingClientRect().width,chrome,rows:rows.map(row=>({text:row.textContent,width:row.getBoundingClientRect().width,parent:row.parentElement.getBoundingClientRect().width,button:row.querySelector('button').getBoundingClientRect().width}))}));
  await open('app.ts');
  await until(()=>document.querySelector('.abele-github-blob')?.textContent.includes('export const value'));
};`
async function repositoryScenario(emptyDirectoryOnly = false) {
  if (!cli) throw new Error('Set ABELE_NODE_CLI to the built node CLI')
  mkdirSync('../.scratch', { recursive: true })
  const dir = mkdtempSync(resolve('../.scratch/r-')),
    projectPath = resolve(dir, 'sample-project')
  mkdirSync(projectPath)
  let identity = {
    GIT_AUTHOR_NAME: 'Ivy',
    GIT_AUTHOR_EMAIL: 'ivy@example.invalid',
    GIT_COMMITTER_NAME: 'Ivy',
    GIT_COMMITTER_EMAIL: 'ivy@example.invalid',
    GIT_AUTHOR_DATE: new Date(Date.now() - 8 * 86400_000).toISOString(),
    GIT_COMMITTER_DATE: new Date(Date.now() - 8 * 86400_000).toISOString(),
  }
  const git = (...args: string[]) =>
    promisify(execFile)('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: projectPath,
      env: { ...process.env, ...identity },
    })
  await git('init', '--initial-branch=main')
  writeFileSync(resolve(projectPath, 'app.ts'), 'export const value = 1\n')
  writeFileSync(resolve(projectPath, 'README.md'), '# Sample repository\n')
  writeFileSync(
    resolve(projectPath, 'history.ts'),
    'export const first = 1\nexport const second = 2\nexport const third = 3\nexport const fourth = 4\n'
  )
  await git('add', '.')
  await git(
    '-c',
    'user.name=Sample',
    '-c',
    'user.email=sample@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'Add sample files\n\nCommitted fixture details from the first author.'
  )
  identity = {
    GIT_AUTHOR_NAME: 'Noah',
    GIT_AUTHOR_EMAIL: 'noah@example.invalid',
    GIT_COMMITTER_NAME: 'Noah',
    GIT_COMMITTER_EMAIL: 'noah@example.invalid',
    GIT_AUTHOR_DATE: new Date(Date.now() - 2 * 86400_000).toISOString(),
    GIT_COMMITTER_DATE: new Date(Date.now() - 2 * 86400_000).toISOString(),
  }
  writeFileSync(
    resolve(projectPath, 'history.ts'),
    'export const first = 1\nexport const second = 2\nexport const third = 30\nexport const fourth = 40\n'
  )
  await git('add', 'history.ts')
  await git(
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'Update sample history\n\nCommitted fixture details from the second author.'
  )
  const head = (await git('rev-parse', 'HEAD')).stdout.trim()
  await git('worktree', 'add', '-b', 'feature', resolve(dir, 'external-worktree'))
  writeFileSync(resolve(projectPath, 'app.ts'), 'export const value = 2\n')
  await git('add', 'app.ts')
  writeFileSync(resolve(projectPath, 'app.ts'), 'export const value = 3\n')
  writeFileSync(resolve(projectPath, 'new.txt'), 'Untracked sample\n')
  let child: ChildProcess | undefined,
    registration = '',
    output = '',
    errors = ''
  const env = { ...process.env, ABELE_CLAUDE_PATH: resolve('tests/fixtures/nodeClaude.mjs') }
  try {
    const enrolled = JSON.parse(
      (
        await promisify(execFile)(
          process.execPath,
          [cli, 'token', 'create', 'sample-reader', '--state-dir', dir, '--json'],
          { env }
        )
      ).stdout
    )
    child = spawn(process.execPath, [cli, 'start', '--state-dir', dir, '--port', '0', '--json'], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout!.on('data', (data) => {
      output += data
    })
    child.stderr!.on('data', (data) => {
      errors += data
    })
    for (let i = 0; i < 300 && !output.includes('"listening"'); i++) {
      if (child.exitCode !== null) throw new Error(errors)
      await pause(20)
    }
    const ready = JSON.parse(output.split('\n').find((line) => line.includes('"listening"'))!)
    await evalLong(`(()=>{
      const original=console.debug,rows=[];
      window.__sampleRepositoryTrace={rows,original};
      console.debug=(...args)=>{original(...args);if(String(args[0]).startsWith('[Abele] node repository:')||String(args[0]).startsWith('[Abele] node comparison:')||String(args[0]).includes('request failed')){rows.push(JSON.parse(JSON.stringify([Date.now(),...args],(_key,value)=>value instanceof Error?{message:value.message,code:value.code,stack:value.stack}:value)));if(rows.length>1000)rows.shift()}};
      return 'trace started';
    })()`)
    registration = await evalLong(`(async()=>{${prelude}
      const node=await nodes.add('Sample repository node','http://127.0.0.1:${ready.port}',${JSON.stringify(enrolled.token)});
      window.__sampleRepositoryNode=node.id;
      const client=nodes.connection(node.id).client,project=await client.registerProject(${JSON.stringify(projectPath)},'trusted');
      await client.setRepositorySettings({project_id:project.project_id,external_read:false,default_branch:'main'});
      const catalogue=await client.repository.worktrees({project_id:project.project_id,include_selection:true});
      const workspace=catalogue.entries.find(w=>w.kind==='root');
      window.__sampleRepositoryProject=project.project_id;window.__sampleRepositoryWorkspace=workspace.worktree_id;
      // A folder as a whole opens in the node panel, with that place chosen, not in a tab.
      await api.openNodeRepository(node.id,project.project_id,workspace.worktree_id);
      const panel=()=>document.querySelector('.abele-node-sidebar');
      await until(()=>panel()?.querySelector('.abele-node-place__name')?.textContent.trim()==='main'&&panel().querySelector('.abele-node-place__where')?.textContent.trim()==='sample-project');
      if(app.workspace.getLeavesOfType('abele-github').some(l=>l.view.model?.sourceTarget?.source?.node===node.id))throw Error('The folder opened a repository tab');
      return node.id;
    })()`)
    // The worktrees and the independent status columns are the node panel's: a partly staged file
    // is both a change and staged, an untracked one only a change, and the external worktree is
    // offered to attach from the place's menu.
    await evalLong(`(async()=>{${prelude}
      const panel=()=>document.querySelector('.abele-node-sidebar');
      const changes=panel().querySelector('.abele-node-modes [role="tab"][aria-label^="Changes"]');
      if(changes.getAttribute('aria-selected')!=='true')changes.click();
      const group=title=>[...panel().querySelectorAll('.abele-file-tree__group')].find(g=>g.querySelector(':scope > .tree-item-self .abele-tree-item__text')?.textContent.trim()===title);
      const paths=title=>[...(group(title)?.querySelectorAll('.tree-item-self[data-path]')??[])].map(r=>r.dataset.path);
      await until(()=>paths('Changes').includes('app.ts')&&paths('Changes').includes('new.txt')&&paths('Staged').includes('app.ts'));
      if(paths('Staged').includes('new.txt'))throw Error('An untracked file is shown as staged');
      await menuUi(()=>panel().querySelector('.abele-node-place > .abele-obsidian-icon'),'Attach a worktree',item=>item.click());
      await until(()=>{const modal=document.querySelector('.modal.abele-modal');return modal?.textContent.includes('Agent execution still needs separate approval')&&modal});
      require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/attach-permission-desktop.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
      await clickUi(()=>[...document.querySelectorAll('.modal.abele-modal button')].find(button=>button.textContent.trim()==='Allow editing'));
      await until(()=>[...document.querySelectorAll('.prompt .suggestion-item')].find(el=>el.querySelector('.suggestion-title')?.textContent==='feature'&&el.querySelector('.suggestion-note')?.textContent.includes('external-worktree')));
      require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/attach-picker-desktop.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
      await clickUi(()=>[...document.querySelectorAll('.prompt .suggestion-item')].find(el=>el.querySelector('.suggestion-title')?.textContent==='feature'&&el.querySelector('.suggestion-note')?.textContent.includes('external-worktree')));
      await until(()=>!document.querySelector('.prompt'));
      await until(()=>panel().querySelector('.abele-node-place__name')?.textContent.trim()==='feature');
      const connection=nodes.connection(window.__sampleRepositoryNode);
      window.__sampleRepositoryExternal=api.NodePathService.getInstance().model(window.__sampleRepositoryNode).current.value.id;
      if(!(await connection.client.repository.editingStatus({worktree_id:window.__sampleRepositoryExternal})).enabled)throw Error('Attaching did not enable the approved file editing');
      require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/attached-worktree-desktop.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
      await api.NodePathService.getInstance().model(window.__sampleRepositoryNode).select(window.__sampleRepositoryWorkspace);
      await until(()=>panel().querySelector('.abele-node-place__name')?.textContent.trim()==='main');
      // The independent save-lock scenario below starts with its approval explicitly revoked.
      await connection.client.repository.editing({worktree_id:window.__sampleRepositoryExternal,enabled:false});
      return 'panel status';
    })()`)
    await evalLong(`(async()=>{${prelude}
      const panel=()=>document.querySelector('.abele-node-sidebar');
      const row=path=>panel()?.querySelector('[data-path="'+path+'"]');
      const files=panel().querySelector('.abele-node-modes [role="tab"][aria-label^="Files"]');files.click();
      await until(()=>row('README.md'));
      const expand=async path=>{await useUi(()=>row(path),target=>{if(target.getAttribute('aria-expanded')==='false')target.click()});await until(()=>row(path)?.getAttribute('aria-expanded')==='true')};
      const operate=async(path,label,value,preview=false)=>{
        const previousItems=new Set(document.querySelectorAll('.menu-item'));
        const previousModals=new Set(document.querySelectorAll('.modal.abele-modal'));
        const opened=()=>[...document.querySelectorAll('.modal.abele-modal')].find(modal=>!previousModals.has(modal));
        // Resolve and dispatch in the same turn; a refresh may replace rows between polls.
        await until(()=>{const target=row(path);if(!target?.isConnected)return false;target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:100,clientY:200}));return true});
        const action=()=>[...document.querySelectorAll('.menu-item')].find(item=>!previousItems.has(item)&&item.querySelector('.menu-item-title')?.textContent.trim()===label);
        let selected,menuConnectedAtClick=false;
        // Do not retain a menu item across an await: Obsidian may replace it before the click.
        await until(()=>{const item=action();if(!item?.isConnected||item.classList.contains('is-disabled'))return false;selected=item;menuConnectedAtClick=item.isConnected;item.click();return true});
        let stage='menu dismissal', modal, initialValue, submittedValue;
        try {
          await until(()=>!selected.isConnected);
          stage='pre-dialog action';
          modal=await until(opened);
          stage='prompt input';
          if(value!==undefined)await useUi(()=>modal.querySelector('input'),input=>{
            initialValue=input.value;
            input.value=value;
            input.dispatchEvent(new Event('input',{bubbles:true}));
            submittedValue=input.value;
          });
          // Delete opens its confirmation directly; move/rename first ask for the new name.
          if(preview&&label==='Delete…')return modal;
          stage='submit';
          const submit=label.startsWith('New ')?'Create':label.replace(/…$/, '');
          await clickUi(()=>[...modal.querySelectorAll('button')].find(button=>button.textContent.trim()===submit));
          stage='submitted dialog dismissal';
          await until(()=>!modal.isConnected);
          if(preview){
            stage='directory confirmation';
            return await until(()=>{
              const confirmation=opened();
              return confirmation&&!confirmation.querySelector('input')&&confirmation.querySelector('[aria-expanded]')&&confirmation;
            });
          }
          return {initialValue,submittedValue};
        } catch(error) {
          throw Error(String(error)+'; '+JSON.stringify({path,label,stage,initialValue,submittedValue,dialog:modal?.textContent.slice(0,500),menuConnectedAtClick,menuConnectedAfterDismissal:selected.isConnected,currentRowConnected:row(path)?.isConnected,currentRowSelected:row(path)?.getAttribute('aria-current'),notices:[...document.querySelectorAll('.notice')].map(el=>el.textContent),menus:[...document.querySelectorAll('.menu')].map(el=>el.textContent.slice(0,200)),connection:nodes.connection(window.__sampleRepositoryNode).state.value}));
        }
      };
      await operate('README.md','New folder…','sample-created');
      await until(()=>require('fs').existsSync(${JSON.stringify(projectPath)}+'/sample-created'));
      if(${emptyDirectoryOnly}){
        await until(()=>row('sample-created'));
        return 'empty directory visible';
      }
      // New folders start folded; open the parent before checking mutations inside it.
      await expand('sample-created');
      await operate('README.md','New file…','sample-created/new-file.ts');
      await until(()=>require('fs').existsSync(${JSON.stringify(projectPath)}+'/sample-created/new-file.ts'));
      await until(()=>row('sample-created/new-file.ts'));
      // The tree row and tab state can appear before the editor finishes loading.
      // A split comparison has a read-only CodeMirror pane before the working editor.
      await until(()=>app.workspace.getLeavesOfType('abele-node-file').some(leaf=>{
        const state=leaf.getViewState().state;
        return state?.target?.registrationId===window.__sampleRepositoryNode&&state.path==='sample-created/new-file.ts'&&state.edit&&
          leaf.view.containerEl.querySelector('.cm-content[contenteditable="true"]')!==null;
      }));
      const exists=path=>require('fs').existsSync(${JSON.stringify(projectPath)}+'/'+path);
      const pathClient=nodes.connection(window.__sampleRepositoryNode).client.nodePath;
      const originalMove=Object.getOwnPropertyDescriptor(pathClient,'fileMove');
      const move=pathClient.fileMove;
      let form, request;
      pathClient.fileMove=async function(params,operation){
        request={from:params.from,to:params.to,state:'sent'};
        try {
          const result=await move.call(this,params,operation);
          request.state=result.state;
          return result;
        } catch(error) {
          request.state='refused';
          request.error=String(error);
          throw error;
        }
      };
      const renameState=()=>({
        oldExists:exists('sample-created/new-file.ts'),
        newExists:exists('sample-created/renamed.ts'),
        form,
        request:request??'no file move requested',
        sidebar:!!panel(),
        folderExpanded:row('sample-created')?.getAttribute('aria-expanded'),
        rows:[...panel()?.querySelectorAll('[data-path]')??[]].map(el=>el.getAttribute('data-path')).slice(0,40),
        notices:[...document.querySelectorAll('.notice')].map(el=>el.textContent),
      });
      try {
        form=await operate('sample-created/new-file.ts','Rename…','renamed.ts');
        await until(()=>exists('sample-created/renamed.ts')&&!exists('sample-created/new-file.ts'));
        await until(()=>row('sample-created/renamed.ts')&&!row('sample-created/new-file.ts'));
      } catch(error) {
        throw Error(String(error)+'; rename state '+JSON.stringify(renameState()));
      } finally {
        if(originalMove)Object.defineProperty(pathClient,'fileMove',originalMove);
        else delete pathClient.fileMove;
      }
      const advertised=nodes.connection(window.__sampleRepositoryNode).client.channel?.channel?.welcome?.methods??[];
      if(advertised.includes('repository.v1.file.directory')){
        const folderAction=async(path,label,destination)=>{
          const confirmation=await operate(path,label,destination,true);
          await clickUi(()=>confirmation.querySelector('[aria-expanded="false"]'));
          await until(()=>confirmation.textContent.includes('renamed.ts'));
          require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/folder-'+label.replace(/…$/,'').toLowerCase()+'.png',(await require('@electron/remote').getCurrentWindow().webContents.capturePage()).toPNG());
          await until(()=>confirmation.isConnected&&confirmation.textContent.includes('renamed.ts'));
          await clickUi(()=>[...confirmation.querySelectorAll('button')].find(button=>button.textContent.trim()===label.replace(/…$/,'')));
          await until(()=>!confirmation.isConnected);
        };
        await folderAction('sample-created','Rename…','sample-renamed');
        await until(()=>row('sample-renamed')&&!row('sample-created'));
        await folderAction('sample-renamed','Move…','sample-moved-folder');
        await until(()=>row('sample-moved-folder')&&!row('sample-renamed'));
        await folderAction('sample-moved-folder','Delete…');
        await until(()=>!row('sample-moved-folder'));
        await operate('README.md','New folder…','sample-created');
        await expand('sample-created');
        await operate('README.md','New file…','sample-created/renamed.ts');
        await until(()=>row('sample-created/renamed.ts'));
      }
      await operate('sample-created/renamed.ts','Move…','sample-moved.ts');
      await until(()=>row('sample-moved.ts')&&!row('sample-created/renamed.ts'));
      await operate('sample-moved.ts','Delete…');
      await until(()=>panel()&&!row('sample-moved.ts')).catch(error=>{throw Error(String(error)+'; '+JSON.stringify({exists:require('fs').existsSync(${JSON.stringify(projectPath)}+'/sample-moved.ts'),notices:[...document.querySelectorAll('.notice')].map(el=>el.textContent),row:row('sample-moved.ts')?.outerHTML,connection:nodes.connection(window.__sampleRepositoryNode).state.value}))});
      for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.getViewState().state?.target?.registrationId===window.__sampleRepositoryNode)leaf.detach();
      return 'file operations applied and tree refreshed';
    })()`)
    if (emptyDirectoryOnly) return
    const state = JSON.parse(
      await evalLong(`(async()=>{${prelude}
      // The tab's home is the folder's top level, with no file tree beside it.
      await api.openNodeRepository(window.__sampleRepositoryNode,window.__sampleRepositoryProject,window.__sampleRepositoryWorkspace,{location:{kind:'home'}});
      const view=await (async()=>{let found;await until(()=>(found=app.workspace.getLeavesOfType('abele-github').find(l=>l.view.model?.sourceTarget?.provider==='node')?.view)?.contentEl.querySelector('.abele-github-folder')?.textContent.includes('app.ts'));return found})();
      const root=view.contentEl.querySelector('.abele-github-folder');
      if(view.contentEl.querySelector('.abele-github-home'))throw Error('A node tab still has a home page');
      if(view.contentEl.querySelector('.abele-github-tree'))throw Error('A node tab still has a file tree beside it');
      if(!view.contentEl.querySelector('[aria-label="Show in the node panel"]'))throw Error('Show in the node panel is missing');
      ${homeFills}await homeFills(root,'desktop-home.png',true);
      const state=view.getState();if(JSON.stringify(state).includes('127.0.0.1')||JSON.stringify(state).includes(${JSON.stringify(enrolled.token)}))throw Error('Credentials leaked into state');
      const fileRow=[...root.querySelectorAll('.abele-github-folder__list .tree-item-self')].find(el=>el.textContent.includes('app.ts'));
      if(!fileRow)throw Error('Ordinary repository file navigation is missing');fileRow.click();
      await until(()=>document.querySelector('.abele-github-blob')?.textContent.includes('value = 3'));
      document.querySelector('[aria-label="Toggle line blame"]').click();await until(()=>document.querySelector('.abele-github-blame-range')?.textContent.includes('Uncommitted'));
      ${committedBlame}await committedBlame(window.__sampleRepositoryNode,window.__sampleRepositoryProject,window.__sampleRepositoryWorkspace,'blame-committed-desktop.png');
      await menuUi(()=>document.querySelector('[aria-label="Repository actions"]'),'File history',item=>item.click());await until(()=>document.querySelector('.abele-github-commits')?.textContent.includes('Add sample files'));
      const search=[...document.querySelectorAll('.abele-github-header .abele-obsidian-icon')].find(el=>el.getAttribute('aria-label')?.startsWith('Search the code'));if(!search)throw Error('Search action missing: '+[...document.querySelectorAll('.abele-github-header .abele-obsidian-icon')].map(el=>el.outerHTML).join('|'));search.click();
      await useUi(()=>document.querySelector('.abele-github-search input'),input=>{input.value='value';input.dispatchEvent(new Event('input',{bubbles:true}))});
      await until(()=>document.querySelector('.abele-github-search__results')?.textContent.includes('app.ts'));
      {const capture=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/search-live-desktop.png',capture.toPNG())}
      return JSON.stringify(state);
    })()`)
    )
    expect(state.sourceTarget.provider).toBe('node')
    const ids = JSON.parse(
      evalRaw(
        `JSON.stringify({project:window.__sampleRepositoryProject,workspace:window.__sampleRepositoryWorkspace})`
      )
    )
    writeFileSync(resolve(projectPath, 'app.ts'), 'export const value = 4\n')
    console.log('[repository external edit]', { at: Date.now(), value: 4 })
    await evalLong(
      `(async()=>{${prelude}await until(()=>document.querySelector('.abele-github-blob')?.textContent.includes('value = 4'));return 'refreshed'})()`
    )
    await evalLong(`(async()=>{${prelude}
      // Refreshed text renders before the asynchronous draft base is admitted.
      const code=await until(()=>{const el=document.querySelector('.abele-github-blob > .abele-github-code .cm-content');return el?.contentEditable==='true'&&el});
      const editor=api.codeView(code);editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:${JSON.stringify(draftText)}},selection:{anchor:10}});
      await until(()=>[...document.querySelectorAll('.abele-node-save button')].some(b=>b.textContent.trim()==='Save file'&&!b.disabled));
      const scroller=code.closest('.abele-github-layout__main');
      // A human scroll interrupts the refresh settling pin before choosing the fixture offset.
      scroller.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:400}));scroller.scrollTop=400;await wait(100);
      window.__sampleRepositoryScroll=scroller.scrollTop;if(scroller.scrollTop<100)throw Error('Scroll fixture was not tall enough');
      window.__sampleRepositoryCursor=editor.state.selection.main.anchor;return 'draft retained';
    })()`)
    writeFileSync(resolve(projectPath, 'app.ts'), 'export const value = 6\n')
    console.log('[repository external edit]', { at: Date.now(), value: 6 })
    await evalLong(`(async()=>{${prelude}
      await until(()=>document.querySelector('.abele-node-save__state')?.textContent.includes('Changed on disk'));
      const code=document.querySelector('.abele-github-blob > .abele-github-code .cm-content'),editor=api.codeView(code);
      if(!editor.state.doc.toString().includes('value = 5'))throw Error('Refresh lost the draft');
      if(editor.state.selection.main.anchor!==window.__sampleRepositoryCursor)throw Error('Refresh lost the cursor');
      if(Math.abs(code.closest('.abele-github-layout__main').scrollTop-window.__sampleRepositoryScroll)>1)throw Error('Refresh lost the scroll position: '+JSON.stringify({expected:window.__sampleRepositoryScroll,actual:code.closest('.abele-github-layout__main').scrollTop,height:code.closest('.abele-github-layout__main').scrollHeight,viewport:code.closest('.abele-github-layout__main').clientHeight,lines:editor.state.doc.lines,cursor:editor.state.selection.main.anchor}));
      if(document.querySelector('.abele-node-save').textContent.includes('Use loaded version as base'))throw Error('Duplicate reconciliation action');
      const choices=[...document.querySelectorAll('.abele-node-save__state button')].map(b=>b.textContent.trim());
      if(JSON.stringify(choices)!==JSON.stringify(['Reload','Keep mine']))throw Error('Unexpected reconciliation choices: '+choices);
      await clickUi(()=>[...document.querySelectorAll('.abele-node-save__state button')].find(b=>b.textContent.trim()==='Keep mine'));
      await until(()=>!document.querySelector('.abele-node-save__state')&&[...document.querySelectorAll('.abele-node-save button')].some(b=>b.textContent.trim()==='Save file'&&!b.disabled));
      return 'new disk base adopted without saving';
    })()`)
    expect(readFileSync(resolve(projectPath, 'app.ts'), 'utf8')).toBe('export const value = 6\n')
    // A second external writer wins after explicit adoption; Save must still detect that race.
    await evalLong(`(async()=>{${prelude}
      // Saving persists its intent asynchronously. Introduce the competing writer only once
      // the expected base is captured, so this measures server conflict detection, not a watcher race.
      const repository=nodes.connection(window.__sampleRepositoryNode).client.repository,original=repository.write;
      let competed=false;
      repository.write=async function(...args){
        competed=true;
        require('fs').writeFileSync(${JSON.stringify(resolve(projectPath, 'app.ts'))},'export const value = 9\\n');
        return original.apply(this,args);
      };
      try{
        await clickUi(()=>[...document.querySelectorAll('.abele-node-save button')].find(b=>b.textContent.trim()==='Save file'));
        await until(()=>document.querySelector('.abele-node-save')?.textContent.includes('Conflict ·'));
        if(!competed)throw Error('Save did not reach the competing writer');
      }finally{repository.write=original}
      return 'conflict retained';
    })()`)
    expect(readFileSync(resolve(projectPath, 'app.ts'), 'utf8')).toBe('export const value = 9\n')
    await evalLong(`(async()=>{${prelude}
      await clickUi(()=>[...document.querySelectorAll('.abele-node-save__state button')].find(b=>b.textContent.trim()==='Keep mine'));
      await until(()=>!document.querySelector('.abele-node-save__state')&&[...document.querySelectorAll('.abele-node-save button')].some(b=>b.textContent.trim()==='Save file'&&!b.disabled));
      await clickUi(()=>[...document.querySelectorAll('.abele-node-save button')].find(b=>b.textContent.trim()==='Save file'));
      await until(()=>document.querySelector('.abele-node-save')?.textContent.includes('Saved ·'));
      await api.openNodeRepository(window.__sampleRepositoryNode,window.__sampleRepositoryProject,window.__sampleRepositoryExternal,{path:'app.ts'});
      const external=app.workspace.getLeavesOfType('abele-github').find(l=>l.view.model?.sourceTarget?.source.workspace===window.__sampleRepositoryExternal).view.contentEl;
      await until(()=>external.querySelector('[aria-label="Allow external workspace editing"]'));
      await until(()=>external.querySelector('.abele-github-blob > .abele-github-code .cm-content'));
      if(external.querySelector('.abele-github-blob > .abele-github-code .cm-content').contentEditable!=='false')throw Error('External editing was enabled without approval');
      external.querySelector('[aria-label="Allow external workspace editing"]').click();
      await until(()=>[...document.querySelectorAll('.modal button')].some(b=>b.textContent.trim()==='Allow editing'));
      await clickUi(()=>[...document.querySelectorAll('.modal button')].find(b=>b.textContent.trim()==='Allow editing'));
      await until(()=>external.querySelector('.abele-github-blob > .abele-github-code .cm-content')?.contentEditable==='true');
      const code=external.querySelector('.abele-github-blob > .abele-github-code .cm-content'),editor=api.codeView(code);
      editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:'export const value = 7\\n'}});
      await until(()=>[...external.querySelectorAll('.abele-node-save button')].some(b=>b.textContent.trim()==='Save file'&&!b.disabled));
      await clickUi(()=>[...external.querySelectorAll('.abele-node-save button')].find(b=>b.textContent.trim()==='Save file'));
      await until(()=>external.querySelector('.abele-node-save')?.textContent.includes('Saved ·'));
      external.querySelector('[aria-label="Allow external workspace editing"]').click();
      await until(()=>[...document.querySelectorAll('.modal button')].some(b=>b.textContent.trim()==='Turn off editing'));
      await clickUi(()=>[...document.querySelectorAll('.modal button')].find(b=>b.textContent.trim()==='Turn off editing'));
      await until(()=>external.querySelector('.abele-github-blob > .abele-github-code .cm-content')?.contentEditable==='false');
      return 'external approval and revocation verified';
    })()`)
    expect(readFileSync(resolve(projectPath, 'app.ts'), 'utf8')).toBe(draftText)
    expect(readFileSync(resolve(dir, 'external-worktree/app.ts'), 'utf8')).toBe(
      'export const value = 7\n'
    )
    await evalLong(`(async()=>{${prelude}
      const session={conversationVersion:{value:0},branchSelectionVersion:0},context={session,interactive:true};
      const tools=api.createAgentTools({everything:true,nodeRepositoryApproval:async()=>true});
      const ids={node:window.__sampleRepositoryNode,project:window.__sampleRepositoryProject,workspace:window.__sampleRepositoryWorkspace,path:'app.ts'};
      const read=await tools.find(t=>t.name==='node_file').execute('read',ids,undefined,context).catch(error=>{throw Error('Current file read failed: '+error.message)});
      const contentId=read.content[0].text.match(/Exact file content identity: ([a-f0-9]{64})/)[1];
      const proposal=tools.find(t=>t.name==='node_propose_edit'),params={...ids,expected_content_id:contentId,text:'export const value = 8\\n'};
      let refused=false;try{await proposal.execute('unapproved',params,undefined,context)}catch(e){refused=e.message.includes('per-edit')}
      if(!refused)throw Error('Proposal accepted without per-edit approval');
      await proposal.execute('approved',params,undefined,{...context,approved:true}).catch(error=>{throw Error('Edit proposal failed: '+error.message)});
      await until(()=>[...document.querySelectorAll('.abele-github-blob > .abele-github-code .cm-content')].some(el=>el.getBoundingClientRect().width&&el.textContent.includes('value = 8')));
      return 'proposal retained without a node save';
    })()`)
    expect(readFileSync(resolve(projectPath, 'app.ts'), 'utf8')).toBe(draftText)
    await evalLong(`(async()=>{${prelude}
      const root=app.workspace.getLeavesOfType('abele-github').find(l=>l.view.model?.sourceTarget?.source.workspace===window.__sampleRepositoryWorkspace).view.contentEl;
      root.querySelector('.abele-node-save [aria-label="Reload current version"]').click();
      await until(()=>[...document.querySelectorAll('.modal button')].some(b=>b.textContent.trim()==='Cancel'));
      await clickUi(()=>[...document.querySelectorAll('.modal button')].find(b=>b.textContent.trim()==='Cancel'));
      await until(()=>!document.querySelector('.modal')&&!root.querySelector('.abele-node-save [aria-label="Reload current version"]').disabled);
      if(!root.querySelector('.abele-github-blob > .abele-github-code').textContent.includes('value = 8'))throw Error('Cancel lost the draft');
      root.querySelector('.abele-node-save [aria-label="Reload current version"]').click();
      await until(()=>[...document.querySelectorAll('.modal button')].some(b=>b.textContent.trim()==='Reload'));
      await clickUi(()=>[...document.querySelectorAll('.modal button')].find(b=>b.textContent.trim()==='Reload'));
      await until(()=>root.querySelector('.abele-github-blob > .abele-github-code')?.textContent.includes('value = 5'));
      return 'reload confirmed from disk';
    })()`)
    expect(readFileSync(resolve(projectPath, 'app.ts'), 'utf8')).toBe(draftText)
    await evalLong(`(async()=>{${prelude}
      await api.openNodeRepository(window.__sampleRepositoryNode,window.__sampleRepositoryProject,window.__sampleRepositoryWorkspace,{location:{kind:'comparison',base:${JSON.stringify(head)},head:'Working tree',direct:true}});
      await until(()=>document.querySelector('.abele-github-compare')?.textContent.includes('value = 5'));
      await menuUi(()=>document.querySelector('[aria-label="Choose changes to review"]'),'Ready for commit',item=>item.click());
      await until(()=>document.querySelector('.abele-github-compare')?.textContent.includes('value = 2'));
      return 'compared';
    })()`)
    console.log(
      '[repository refresh trace]',
      evalRaw('JSON.stringify(window.__sampleRepositoryTrace?.rows)')
    )
    await withEmulatedPhone(() =>
      evalLong(`(async()=>{${prelude}${homeFills}
        try {
        await api.openNodeRepository(${JSON.stringify(registration)},${JSON.stringify(ids.project)},${JSON.stringify(ids.workspace)},{location:{kind:'home'}});
        await until(()=>[...document.querySelectorAll('.abele-github-folder')].some(el=>el.getBoundingClientRect().width));
        await homeFills([...document.querySelectorAll('.abele-github-folder')].find(el=>el.getBoundingClientRect().width),'phone-home.png',false);
        ${committedBlame}await committedBlame(${JSON.stringify(registration)},${JSON.stringify(ids.project)},${JSON.stringify(ids.workspace)},'blame-committed-phone.png');
        const live=app.workspace.getLeavesOfType('abele-github').find(l=>l.view.model?.sourceTarget?.source.workspace===${JSON.stringify(ids.workspace)}&&l.view.contentEl.getBoundingClientRect().width)?.view.contentEl;
        if(!live)throw Error('Phone repository view is missing');
        const search=[...live.querySelectorAll('.abele-github-header .abele-obsidian-icon')].find(el=>el.getAttribute('aria-label')?.startsWith('Search the code'));search.click();
        await useUi(()=>live.querySelector('.abele-github-search input'),input=>{input.value='value';input.dispatchEvent(new Event('input',{bubbles:true}))});
        await until(()=>live.querySelector('.abele-github-search__results')?.textContent.includes('app.ts'));
        {const capture=await require('@electron/remote').getCurrentWebContents().capturePage();require('fs').writeFileSync(${JSON.stringify(SHOTS)}+'/search-live-phone.png',capture.toPNG())}
        return 'phone home fills';
        } finally {
          // The phone keeps a layout of its own, even when an assertion fails.
          for(const leaf of app.workspace.getLeavesOfType('abele-github'))leaf.detach();
          await app.workspace.requestSaveLayout.run();
        }
      })()`)
    )
  } catch (error) {
    console.log('[repository daemon output]', { output, errors })
    console.log(
      '[repository failure view]',
      evalRaw(
        `JSON.stringify([...document.querySelectorAll('.abele-github-compare,.abele-github-notice')].map(el=>({visible:!!el.getBoundingClientRect().width,text:el.textContent})))`
      )
    )
    throw error
  } finally {
    try {
      try {
        console.log(
          '[repository refresh trace]',
          evalRaw(
            `(()=>{const trace=window.__sampleRepositoryTrace;if(!trace)return 'trace unavailable after reload';console.debug=trace.original;delete window.__sampleRepositoryTrace;return JSON.stringify(trace.rows)})()`
          )
        )
      } catch (error) {
        console.log('[repository refresh trace unavailable]', String(error))
      }
      await evalLong(
        `(async()=>{${prelude}const id=${JSON.stringify(registration)}||window.__sampleRepositoryNode;for(const leaf of app.workspace.getLeavesOfType('abele-github'))if((leaf.view.model?.sourceTarget??leaf.getViewState().state?.sourceTarget)?.source?.node===id)leaf.detach();for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(leaf.getViewState().state?.target?.registrationId===id)leaf.detach();for(const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))leaf.detach();if(id)window.__abeleTest.NodeService.getInstance().remove(id);delete window.__sampleRepositoryNode;delete window.__sampleRepositoryProject;delete window.__sampleRepositoryWorkspace;delete window.__sampleRepositoryExternal;delete window.__sampleRepositoryCursor;delete window.__sampleRepositoryScroll;for(const modal of [...document.querySelectorAll('.modal-container')].reverse())(${modalDismiss})(modal)?.click();await until(()=>!document.querySelector('.modal.abele-modal,.prompt'));return 'restored'})()`
      )
    } finally {
      if (child?.exitCode === null) {
        child.kill('SIGTERM')
        await new Promise<void>((resolve) => child!.once('exit', () => resolve()))
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

it(
  'opens the real node repository in the shared tab, follows history, compares, searches and refreshes external edits',
  () => repositoryScenario(),
  120000
)

it(
  'keeps an acknowledged empty directory in the node working tree',
  () => repositoryScenario(true),
  120000
)
