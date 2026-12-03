import { expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { evalLong } from './helpers/obsidianCli'
import { withNode } from './helpers/nodeAccessFixture'
import { shotDir } from './helpers/shots'
import { targets } from './helpers/target'
import { nodeFixtureRegistryCleanup } from './helpers/nodePathRegistry'

targets('desktop')
const shots = shotDir('node-folder-recovery')
const prelude = `
const api=window.__abeleTest,nodes=api.NodeService.getInstance();
const state=window.__nodeFolderRecovery;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const until=async(fn,label)=>{for(let i=0;i<400;i++){const value=fn();if(value)return value;await wait(50)}throw Error('Did not settle: '+label)};
const visible=selector=>[...document.querySelectorAll(selector)].find(el=>el.getBoundingClientRect().width>0&&!el.closest('.workspace-leaf.mod-hidden'));
const button=(root,text)=>[...root.querySelectorAll('button')].find(el=>el.textContent.trim()===text);
const model=()=>api.NodePathService.getInstance().model(state.registration);
`

async function capture(name: string) {
  await evalLong(`(async()=>{
    await new Promise(resolve=>setTimeout(resolve,250));
    const image=await require('@electron/remote').getCurrentWebContents().capturePage();
    require('fs').writeFileSync(${JSON.stringify(resolve(shots, name + '.png'))},image.toPNG());
    return 'captured';
  })()`)
}

it('confirms a replaced folder and explains a real linked-worktree removal refusal', async () => {
  await withNode(async ({ repo, port, token }) => {
    const git = (...args: string[]) => {
      const result = spawnSync('/usr/bin/git', args, { cwd: repo, encoding: 'utf8' })
      expect(result.status, result.stderr).toBe(0)
    }
    try {
      await evalLong(`(async()=>{${prelude}
        const registration=await nodes.add('Sample recovery node','http://127.0.0.1:${port}',${JSON.stringify(token)});
        window.__nodeFolderRecovery={registration:registration.id};
        await until(()=>nodes.connection(registration.id).client.connected,'node connection');
        const client=nodes.connection(registration.id).client;
        const description=await client.describe();
        const version=String(description.node_version??'').split('.');
        const [major,minor,patch]=version.map(Number);
        if(version.length!==3||!version.every(part=>/^(0|[1-9][0-9]*)$/.test(part))||![major,minor,patch].every(Number.isSafeInteger)||!(major>0||minor>4||(minor===4&&patch>=85)))
          throw Error('Expected node 0.4.85 or newer; received '+String(description.node_version));
        const project=await client.nodePath.register({path:${JSON.stringify(repo)},trust:'untrusted',exact_root:true});
        window.__nodeFolderRecovery.project=project.project_id;
        await api.NodePathService.getInstance().ready(registration.id);
        const current=api.NodePathService.getInstance().model(registration.id);
        await current.refresh();
        await current.select(current.targets.value.find(target=>target.projectId===project.project_id).id);
        const leaf=app.workspace.getLeavesOfType('abele-node-sidebar')[0]??app.workspace.getLeftLeaf(false);
        if(!leaf)throw Error('No node drawer leaf');
        await leaf.setViewState({type:'abele-node-sidebar',active:true,state:{registrationId:registration.id}});
        await app.workspace.revealLeaf(leaf);app.workspace.leftSplit.expand();
        await until(()=>visible('.abele-file-tree')?.textContent.includes('sample.txt'),'original folder files');
        return 'registered';
      })()`)

      // Keep the old directory alive so the filesystem cannot reuse its identity.
      renameSync(repo, repo + '-previous')
      mkdirSync(repo)
      writeFileSync(resolve(repo, 'replacement.txt'), 'Replacement fixture contents\n')
      git('init', '-b', 'main')
      git('add', '.')
      git(
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        'replacement fixture'
      )

      await evalLong(`(async()=>{${prelude}
        await model().refresh();
        await until(()=>visible('.abele-node-panel [role="alert"]')?.textContent.includes('folder on disk'),'identity explanation');
        if(!button(visible('.abele-node-panel'),'Confirm this folder'))throw Error('Missing identity confirmation');
        if(visible('.abele-file-tree'))throw Error('Stale folder files remain visible');
        return 'identity changed';
      })()`)
      await capture('desktop-identity-changed')
      await evalLong(`(async()=>{${prelude}
        button(visible('.abele-node-panel'),'Confirm this folder').click();
        await until(()=>model().current.value?.projectId!==state.project&&visible('.abele-file-tree')?.textContent.includes('replacement.txt'),'replacement folder opened');
        if(model().unavailable.value)throw Error('Confirmed folder remains unavailable');
        state.project=model().current.value.projectId;
        return 'confirmed';
      })()`)
      await capture('desktop-confirmed-folder')

      await evalLong(`(async()=>{${prelude}
        const client=nodes.connection(state.registration).client;
        const reservation=await client.nodePath.createWorkspace({project_id:state.project,branch:'sample-topic',base_ref:'HEAD'});
        let job;
        for(let i=0;i<400;i++){job=await client.getJob(reservation.job_id);if(!['queued','running'].includes(job.state))break;await wait(50)}
        if(job.state!=='succeeded')throw Error('Linked worktree creation failed: '+JSON.stringify(job));
        await model().refresh();
        const copy=model().currentFolder.value.copies.find(copy=>copy.kind!=='project');
        if(!copy)throw Error('Linked worktree absent from catalogue');
        state.worktreeName=copy.branch;
        visible('.abele-node-place > .abele-obsidian-icon').click();
        const remove=await until(()=>[...document.querySelectorAll('.menu-item')].find(el=>el.textContent.includes('Remove the folder from the node')),'folder removal menu');
        remove.click();
        const confirm=await until(()=>[...document.querySelectorAll('.modal button')].find(el=>el.textContent.trim()==='Remove folder'),'removal confirmation');
        confirm.click();
        await until(()=>[...document.querySelectorAll('.notice,.modal')].some(el=>el.textContent.includes('sample-topic')&&el.textContent.includes('worktree')),'structured worktree blocker');
        if(!(await client.listProjects()).some(project=>project.project_id===state.project))throw Error('Busy project was removed');
        return 'removal blocked';
      })()`)
      await capture('desktop-removal-blocked')
    } finally {
      try {
        await evalLong(`(async()=>{${prelude}
          for(const close of [...document.querySelectorAll('.modal-container .modal-close-button,.modal-container .modal-header-button')].reverse())close.click();
          if(state?.registration){
            for(const leaf of app.workspace.getLeavesOfType('abele-node-sidebar'))if(leaf.view.getState().registrationId===state.registration)leaf.detach();
            await nodes.remove(state.registration);
          }
          delete window.__nodeFolderRecovery;
          return 'cleaned';
        })()`)
      } finally {
        await evalLong(nodeFixtureRegistryCleanup(['Sample recovery node']))
      }
    }
  })
}, 180000)
