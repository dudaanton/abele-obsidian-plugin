import { expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { evalLong, enterPhone, reloadApp } from './helpers/obsidianCli'
import { targets, onPhone } from './helpers/target'
import { startPairedNode } from './helpers/pairedNode'
import { columnShot } from './helpers/columnShots'
import { shotDir } from './helpers/shots'

targets('desktop', 'phone')
const shots = shotDir('abele-node-commit')

async function inspectCommit(label: string) {
  const node = await startPairedNode()
  const project = join(dirname(node.state), 'sample-project')
  const setup = `const api=window.__abeleTest,chats=api.ChatService.getInstance(),client=api.NodeService.getInstance().connection(${JSON.stringify(node.registration)}).client;`
  try {
    const open = async () =>
      evalLong(`(async()=>{${setup}
      const id=chats.createTab(),session=chats.getSession(id);
      window.__sampleCommitChat=id;
      await session.addUserNote('Sample commit approval probe');
      await session.saveForRelease();
      if(!session.currentChatFile.value)throw Error('Sample parent chat was not saved');
      await chats.revealSidebar({focus:false});
      await api.giveNodeChatAccess(session,{kind:'node',node_id:${JSON.stringify(node.node)},access:'edit'});
      const project=(await client.listProjects())[0];
      const root=(await client.repository.worktrees({project_id:project.project_id})).entries.find(entry=>entry.kind==='root');
      window.__sampleCommitArgs={node:${JSON.stringify(node.registration)},project:project.project_id,workspace:root.worktree_id,target_kind:'worktree',expected_head:root.head,message:'Sample staged change',operation_id:crypto.randomUUID()};
      session.pendingToolCalls.value=[{id:'sample-commit',name:'node_git_commit',arguments:window.__sampleCommitArgs}];
      session.ensurePendingToolCallMessage({id:'sample-commit',name:'node_git_commit',arguments:window.__sampleCommitArgs});
    })()`)
    await open()
    const inspect = async (state: string, expected: string) => {
      const report = JSON.parse(
        await evalLong(`(async()=>{
        const deadline=performance.now()+75000; // Two preview attempts and renderer observation.
        let last;
        while(performance.now()<deadline){
          const root=(window.__e2eHost?.surfaces ?? document).querySelector('.abele-ai-chat .abele-tool-approval');
          last=root?.textContent;
          if(root?.textContent.includes(${JSON.stringify(expected)})){
            root.scrollIntoView({block:'center'});
            return JSON.stringify({text:root.textContent,overflow:root.scrollWidth>root.clientWidth+1,files:root.querySelectorAll('[data-node-commit-diff]').length});
          }
          if(root?.querySelector('[data-node-commit-refresh]'))throw Error('Commit preview unavailable: '+last);
          await new Promise(r=>setTimeout(r,50));
        }
        throw Error('Commit preview did not settle for '+${JSON.stringify(state)}+': '+last);
      })()`)
      ) as { text: string; overflow: boolean; files: number }
      expect(report.overflow).toBe(false)
      columnShot(`${shots}/${label}-${state}.png`)
      return report
    }
    expect((await inspect('empty', '0 files')).files).toBe(0)
    writeFileSync(join(project, 'sample.txt'), 'Sample changed content\n')
    const long = 'sample-long-file-name-for-staged-commit-review-on-a-small-screen.txt'
    writeFileSync(join(project, long), 'Sample added content\n')
    await promisify(execFile)('/usr/bin/git', ['add', '--', 'sample.txt', long], { cwd: project })
    await evalLong(
      `(()=>{${setup}const session=chats.activeSession.value;session.updateChatMessage(m=>m.toolCallId==='sample-commit',m=>({...m,toolParams:{...window.__sampleCommitArgs}}));session.updateVisibleMessages()})()`
    )
    const loaded = await inspect('files-folded', long)
    expect(loaded.files).toBe(2)
    expect(loaded.text).not.toContain('+Sample changed content')
    await evalLong(
      `(window.__e2eHost?.surfaces ?? document).querySelector('[data-node-commit-diff] .abele-disclosure__control').click()`
    )
    await inspect('diff-open', '+Sample')
    writeFileSync(join(project, 'sample.bin'), Buffer.from([0, 1, 2, 3]))
    await promisify(execFile)('/usr/bin/git', ['add', '--', 'sample.bin'], { cwd: project })
    await evalLong(
      `(()=>{${setup}const session=chats.activeSession.value;session.updateChatMessage(m=>m.toolCallId==='sample-commit',m=>({...m,toolParams:{...window.__sampleCommitArgs}}));session.updateVisibleMessages()})()`
    )
    expect((await inspect('binary-folded', 'sample.bin')).files).toBe(3)
    const binary = await evalLong(`(async()=>{
      const root=()=>(window.__e2eHost?.surfaces ?? document).querySelector('.abele-ai-chat .abele-tool-approval');
      const row=()=>[...(root()?.querySelectorAll('[data-node-commit-diff]')??[])].find(el=>el.textContent.includes('sample.bin'));
      row().querySelector('.abele-disclosure__control').click();
      const deadline=performance.now()+75000;
      while(performance.now()<deadline){
        if(root()?.querySelector('[data-node-commit-refresh]'))throw Error('Binary patch preview unavailable: '+root()?.textContent);
        const content=row()?.querySelector('.abele-disclosure__content');
        if(content&&!content.querySelector('[data-node-commit-loading]'))return content.textContent.trim();
        await new Promise(r=>setTimeout(r,50));
      }
      throw Error('Binary patch preview did not settle: '+root()?.textContent);
    })()`)
    expect(binary.length).toBeGreaterThan(0)
    await inspect('binary-diff', 'sample.bin')
    await evalLong(
      `(()=>{${setup}const session=chats.activeSession.value;session.updateChatMessage(m=>m.toolCallId==='sample-commit',m=>({...m,toolParams:{...window.__sampleCommitArgs,expected_head:'b'.repeat(40)}}));session.updateVisibleMessages()})()`
    )
    await inspect('stale', 'The folder or worktree has changed')
    const stale = JSON.parse(
      await evalLong(`(()=>{
      const card=(window.__e2eHost?.surfaces ?? document).querySelector('.abele-ai-chat .abele-tool-approval');
        const refresh=[...card.querySelectorAll('button')].find(button=>button.textContent.trim()==='Refresh');
        const deny=[...card.querySelectorAll('button')].find(button=>button.textContent.trim()==='Deny');
        return JSON.stringify({text:card.textContent,disabled:card.querySelector('button.mod-cta').disabled,refresh:!!refresh,compact:refresh?.getBoundingClientRect().width<card.getBoundingClientRect().width*.6,plain:refresh?.classList.contains('clickable-icon'),sameHeight:Math.abs(refresh.getBoundingClientRect().height-deny.getBoundingClientRect().height)<=1});
    })()`)
    )
    expect(stale.text).not.toContain('(stale_resource)')
    expect(stale.disabled).toBe(true)
    expect(stale.refresh).toBe(true)
    expect(stale.compact).toBe(true)
    expect(stale.plain).toBe(false)
    expect(stale.sameHeight).toBe(true)
  } finally {
    await evalLong(
      '(async()=>{const api=window.__abeleTest;if(window.__sampleCommitChat)await api.ChatService.getInstance().deleteChat(window.__sampleCommitChat);delete window.__sampleCommitArgs;delete window.__sampleCommitChat})()'
    )
    await node.close()
  }
}

it('shows real staged files and folded patches, including empty and unavailable states', async () => {
  await inspectCommit(onPhone() ? 'phone' : 'desktop')
}, 240000)

it.skipIf(onPhone())(
  'fits the phone layout',
  async () => {
    try {
      await enterPhone()
      await inspectCommit('phone-emulated')
    } finally {
      await reloadApp('app.emulateMobile(false)')
    }
  },
  240000
)
