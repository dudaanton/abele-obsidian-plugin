import { expect, it } from 'vitest'
import { dirname, join } from 'node:path'
import { targets, TARGET } from './helpers/target'
import { startPairedNode } from './helpers/pairedNode'
import { evalLong } from './helpers/obsidianCli'
import { hostAccessProbe } from './helpers/hostAccessProbe'
import { startNodeAgentTurn, type NodeAgentTurn } from './helpers/nodeAgentTurn'
import { columnShot } from './helpers/columnShots'
import { shotDir } from './helpers/shots'
import { modalDismiss } from './helpers/modalDismiss'
import { openChatSetup } from '../helpers/chatProbeInteractions'

targets('desktop', 'phone')
const shots = shotDir('abele-whole-computer')

it('reviews edits and follows whole-computer commands against a paired daemon', async () => {
  const node = await startPairedNode()
  const chat = 'Sample whole computer.abchat'
  const path = join(dirname(node.state), 'sample-project', 'sample.txt')
  const cwd = dirname(path)
  const browser = (action: string) => evalLong(hostAccessProbe(chat, action))
  const shot = (name: string) => columnShot(`${shots}/${TARGET}-${name}.png`)
  const start = (name: string, params: Record<string, unknown>) =>
    evalLong(startNodeAgentTurn(chat, `[()=>${JSON.stringify({ name, params })}]`))
  const finish = async () =>
    JSON.parse(await evalLong('window.__sampleNodeActionTurn', 90000)) as NodeAgentTurn
  const approve = () =>
    browser("const allow=await until(()=>button('Allow'));allow.click();return true;")
  const dismiss = () =>
    browser(
      `const control=await until(()=> (${modalDismiss.toString()})(document));control.click();return true;`
    )
  try {
    await browser(`
      await chats.openChatFile(await app.vault.create(path,JSON.stringify({v:2,k:'meta',type:'abele-chat',title:'Sample whole computer',created:'2026-01-01'})+'\\n'));
      await chats.revealSidebar({focus:false});
      const root=await until(()=>visible('.abele-ai-chat')[0]);
      await (${openChatSetup.toString()})(root,until);
      const access=button('Access');if(access)access.click();
      const toggle=await until(()=>visible('[role="checkbox"]').find(el=>el.getAttribute('aria-label')?.startsWith('Whole computer')));
      toggle.click();return true;
    `)
    await browser(
      `await until(()=>visible('[role="checkbox"]').find(el=>el.getAttribute('aria-label')?.startsWith('Whole computer')&&el.getAttribute('aria-checked')==='true'));return true;`
    )
    shot('access')
    await dismiss()
    await browser("session.permissionMode.value='confirm-all';return true;")

    await start('node_edit', { path, old_text: 'Sample project', new_text: 'Sample edited file' })
    await browser(
      "await until(()=>visible('pre').find(el=>el.textContent.includes('+Sample edited file')));return true;"
    )
    shot('diff-approval')
    await approve()
    const edited = await finish()
    expect(edited.error, JSON.stringify(edited)).toBeUndefined()
    expect(JSON.parse(edited.calls[0].result).change_id).toBeTruthy()
    await browser(
      "const link=await until(()=>visible('[role=link]').find(el=>el.getAttribute('title')?.endsWith('sample.txt')));link.click();await until(()=>visible('textarea').find(el=>el.value.includes('Sample edited file')));return true;"
    )
    shot('file-link')
    await dismiss()
    await browser("session.permissionMode.value='allow-all';return true;")

    await start('node_command_run', {
      cwd,
      command: 'printf "sample-first\\n"; sleep 3; printf "sample-second\\n"; sleep 8',
      justification: 'Check ordered output.',
    })
    await browser(
      "await until(()=>visible('pre').find(el=>el.textContent.includes('sample-first')));return true;"
    )
    shot('running')
    await browser(
      "await until(()=>visible('pre').find(el=>el.textContent.includes('sample-second')));return true;"
    )
    shot('growing')
    const completed = await finish()
    expect(JSON.parse(completed.calls[0].result)).toMatchObject({ state: 'exited', exit_code: 0 })
    shot('finished')

    await start('node_command_run', {
      cwd,
      command: 'printf "sample failure\\n" >&2; exit 7',
      justification: 'Check failed output.',
    })
    expect(JSON.parse((await finish()).calls[0].result).exit_code).toBe(7)
    shot('failed')

    await start('node_command_run', {
      cwd,
      command: 'printf "sample stopping\\n"; sleep 45',
      justification: 'Check cancellation.',
    })
    await browser(
      "const stop=await until(()=>button('Stop',visible('.abele-chat-msg__detail-row').find(el=>el.querySelector('button')?.textContent.trim()==='Stop')||document));stop.click();return true;"
    )
    expect(JSON.parse((await finish()).calls[0].result).state).toBe('cancelled')
    shot('stopped')
  } finally {
    await browser(
      'if(session){session.abort();await chats.closeTab(session.id)}if(app.vault.getAbstractFileByPath(path))await T.ChatStorage.getInstance().deleteChat(path);delete window.__sampleNodeActionTurn;return true;'
    ).catch(() => {})
    await node.close()
  }
}, 180000)
