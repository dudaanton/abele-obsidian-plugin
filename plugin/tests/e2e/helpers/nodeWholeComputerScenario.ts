import { expect } from 'vitest'
import { dirname, join } from 'node:path'
import { hostAccessProbe } from './hostAccessProbe'
import { startNodeAgentTurn, type NodeAgentTurn } from './nodeAgentTurn'
import { modalDismiss } from './modalDismiss'

export async function nodeWholeComputerScenario(
  state: string,
  {
    evalLong,
    reloadApp,
    restoreTransport,
    shot,
    processAlive,
  }: {
    evalLong(script: string, timeout?: number): Promise<string>
    reloadApp(script: string): Promise<void>
    restoreTransport(): Promise<void>
    shot(name: string): void
    processAlive(pid: number): boolean
  }
) {
  const chat = 'Sample whole computer.abchat'
  const path = join(dirname(state), 'sample-project', 'sample.txt')
  const cwd = dirname(path)
  const browser = (action: string) => evalLong(hostAccessProbe(chat, action))
  const capture = async <T>(name: string, ready: Promise<T>): Promise<T> => {
    try {
      return await ready
    } finally {
      shot(name)
    }
  }
  const start = (name: string, params: Record<string, unknown>) =>
    evalLong(startNodeAgentTurn(chat, `[()=>(${JSON.stringify({ name, params })})]`))
  const finish = async () =>
    JSON.parse(await evalLong('window.__sampleNodeActionTurn', 90000)) as NodeAgentTurn
  const approve = () =>
    browser(
      "const allow=await until('Allow approval button',()=>button('Allow'));allow.click();return true;"
    )
  const dismiss = () =>
    browser(
      `const control=await until('close setup button',()=> (${modalDismiss.toString()})(surfaces));control.click();return true;`
    )
  const closeFileTabs = `for(const leaf of app.workspace.getLeavesOfType('abele-node-file'))if(window.__sampleNodeTabs&&!window.__sampleNodeTabs.has(leaf)&&leaf.getViewState().state?.hostFile)leaf.detach();delete window.__sampleNodeTabs;`
  try {
    await capture(
      'setup-entry',
      browser(`
      await chats.openChatFile(await app.vault.create(path,JSON.stringify({v:2,k:'meta',type:'abele-chat',title:'Sample whole computer',created:'2026-01-01'})+'\\n'));
      await chats.revealSidebar({focus:false});
      await until('composer Access button',()=>visible('.abele-ai-chat .abele-chat-input__scope')[0]);return true;
    `)
    )
    await capture(
      'setup-access',
      browser(
        "visible('.abele-ai-chat .abele-chat-input__scope')[0].click();await until('Access pane in chat setup',()=>visible('.abele-chat-setup .abele-scope-mgr')[0]);return true;"
      )
    )
    await capture(
      'whole-computer-toggle',
      browser(
        `const toggle=await until('Whole computer switch in Nodes',()=>visible('.abele-node-scope-editor [role=checkbox]').find(el=>el.getAttribute('aria-label')?.startsWith('Whole computer')));toggle.scrollIntoView({block:'nearest'});toggle.click();return true;`
      )
    )
    await capture(
      'access',
      browser(
        `await until('enabled Whole computer switch',()=>visible('[role="checkbox"]').find(el=>el.getAttribute('aria-label')?.startsWith('Whole computer')&&el.getAttribute('aria-checked')==='true'));return true;`
      )
    )
    await dismiss()
    await browser("session.permissionMode.value='confirm-all';return true;")

    await start('node_edit', { path, old_text: 'Sample project', new_text: 'Sample edited file' })
    await capture(
      'diff-approval',
      browser(
        "await until('edit approval diff',()=>visible('.abele-chat-msg__diff').find(el=>el.textContent.includes('Sample edited file')));return true;"
      )
    )
    await approve()
    const edited = await capture('edited', finish())
    expect(edited.error, JSON.stringify(edited)).toBeUndefined()
    expect(JSON.parse(edited.calls[0].result).change_id).toBeTruthy()
    await start('node_write', {
      path: join(cwd, 'new-sample.txt'),
      if_version: null,
      text: 'Sample new file',
    })
    await capture(
      'create-approval',
      browser(
        "await until('create approval diff',()=>visible('[data-find-part=newfile]').find(el=>el.textContent.includes('Sample new file')));return true;"
      )
    )
    await approve()
    expect(JSON.parse((await finish()).calls[0].result).change_id).toBeTruthy()
    await capture(
      'file-link',
      browser(
        "window.__sampleNodeTabs=new Set(app.workspace.getLeavesOfType('abele-node-file'));const link=await until('edited file link',()=>visible('[role=link]').find(el=>el.getAttribute('title')?.endsWith('/sample.txt')));link.click();await until('edited text in file tab',()=>visible('[data-host-file-tab] .cm-content').find(el=>el.textContent.includes('Sample edited file')));return true;"
      )
    )
    await browser(`${closeFileTabs}await chats.revealSidebar({focus:false});return true;`)
    await browser("session.permissionMode.value='allow-all';return true;")

    await start('node_command_run', {
      cwd,
      command: 'printf "sample-first\\n"; sleep 5; seq 1 50; printf "sample-second\\n"; sleep 12',
      justification: 'Check ordered output.',
    })
    await capture(
      'running',
      browser(
        "await until('first command output',()=>visible('pre').find(el=>el.textContent.includes('sample-first')));return true;"
      )
    )
    await capture(
      'collapsed-running',
      browser(
        "const output=await until('open command output',()=>visible('.abele-chat-msg__run-output').find(el=>el.textContent.includes('sample-first')));const row=output.closest('.abele-chat-run-row');row.querySelector(':scope > .tree-item-self').click();await until('folded command output and Stop',()=>visible('.abele-chat-run-row.is-collapsed').some(row=>row.querySelector('.abele-chat-run__last-output')?.textContent.includes('sample-first')&&row.querySelector('.abele-obsidian-icon[aria-label=Stop]')));return true;"
      )
    )
    await browser(
      "const stop=await until('folded command Stop',()=>visible('.abele-chat-run-row .abele-obsidian-icon[aria-label=Stop]')[0]);stop.closest('.tree-item-self')?.click();return true;"
    )
    await capture(
      'growing',
      browser(
        "await until('growing command output',()=>visible('pre').find(el=>el.textContent.includes('sample-second')));return true;"
      )
    )
    const completed = await capture('finished', finish())
    expect(JSON.parse(completed.calls[0].result)).toMatchObject({ state: 'exited', exit_code: 0 })

    await start('node_command_run', {
      cwd,
      command: [
        "printf '%s\\n' '#!/bin/sh' 'echo sample hook start >&2' 'sleep 1' 'echo sample hook final line >&2' 'exit 7' > .git/hooks/pre-commit",
        'chmod +x .git/hooks/pre-commit',
        'git -c core.hooksPath=.git/hooks -c commit.gpgsign=false -c user.name=Sample -c user.email=sample@example.invalid commit --allow-empty -m sample',
      ].join(' && '),
      justification: 'Check output from a failing commit hook.',
    })
    const failed = await capture('failed-receipt', finish())
    await capture(
      'collapsed-failed',
      browser(
        "const exit=await until('failed command exit code before folding',()=>visible('.abele-chat-run__exit')[0]);const row=exit.closest('.abele-chat-run-row');const header=row.querySelector(':scope > .tree-item-self[aria-expanded=true]');if(header)header.click();await until('last output under folded failed command',()=>visible('.abele-chat-run-row.is-collapsed .abele-chat-run__last-output').find(el=>el.textContent.includes('sample hook final line')));return true;"
      )
    )
    await capture(
      'failed',
      browser(
        "const exit=await until('failed command exit code',()=>visible('.setting-item-description').find(el=>el.textContent.trim()==='Exit code 1'));const row=exit.closest('.abele-chat-run-row');await openDetails(row);await until('failed hook final output',()=>visible('.abele-chat-msg__run-output').some(el=>el.textContent.includes('sample hook final line')));return true;"
      )
    )
    expect(JSON.parse(failed.calls[0].result)).toMatchObject({
      stderr: expect.stringContaining('sample hook final line'),
      exit_code: 1,
    })

    await start('node_command_run', {
      cwd,
      command: 'printf "sample stopping\\n"; sleep 45',
      justification: 'Check cancellation.',
    })
    await browser(
      "const stop=await until('running command Stop',()=>visible('.abele-obsidian-icon[aria-label=Stop]')[0]);stop.click();return true;"
    )
    expect(JSON.parse((await capture('stopped', finish())).calls[0].result).state).toBe('cancelled')

    await start('node_command_run', {
      cwd,
      command: 'printf "sample pid %s\\n" "$$"; sleep 45',
      justification: 'Check that Chat Stop terminates the process.',
    })
    const pid = Number(
      await capture(
        'chat-stop-running',
        browser(
          "return Number(await until('child PID output',()=>visible('pre').map(el=>/sample pid ([0-9]+)/.exec(el.textContent)?.[1]).find(Boolean)));"
        )
      )
    )
    expect(pid).toBeGreaterThan(1)
    expect(processAlive(pid)).toBe(true)
    await browser('session.abort();return true;')
    await capture('chat-stopped', finish())
    await expect.poll(() => processAlive(pid)).toBe(false)

    await start('node_command_run', {
      cwd,
      command:
        'printf "sample before reload\\n"; sleep 12; printf "sample after reload\\n"; sleep 45',
      background: true,
      justification: 'Check restored monitoring.',
    })
    await finish()
    await capture(
      'before-reload',
      browser(
        "await until('background output before reload',()=>visible('pre').some(el=>el.textContent.includes('sample before reload')));session.markDirty();await session.flush();return true;"
      )
    )
    await reloadApp('location.reload()')
    await restoreTransport()
    const restoredAt = performance.now()
    await capture(
      'reloaded-running',
      browser(
        "await chats.openChatFile(app.vault.getAbstractFileByPath(path));await chats.revealSidebar({focus:false});const restored=chats.getSessionByFile(path);await until('restored run becomes live',()=>{const id=restored?.allMessages.value.find(m=>m.toolParams?.justification==='Check restored monitoring.')?.id;return visible('.abele-chat-msg[data-message-id]').some(el=>el.dataset.messageId===id&&el.querySelector('.abele-obsidian-icon[aria-label=Stop]:not(:disabled)'));});return true;"
      ).then(() => {
        const elapsed = performance.now() - restoredAt
        console.info(
          `Restored host command became live in ${Math.round(elapsed)} ms after transport was back`
        )
        expect(elapsed, 'restored host command recovery time').toBeLessThan(5000)
      })
    )
    await browser(
      "await until('previously stopped command stays stopped after reload',()=>visible('.abele-chat-run-row.is-collapsed').some(el=>el.textContent.includes('Check that Chat Stop terminates the process.')&&el.querySelector('.abele-tree-item__text')?.textContent==='Stopped'&&!el.querySelector('[aria-label=Stop]')));const output=await until('restored command output',()=>visible('.abele-chat-msg__run-output').find(el=>el.textContent.includes('sample after reload')));const row=output.closest('.abele-chat-run-row');window.__sampleRestoredRun=row.getAttribute('data-run-ids');const stop=await until('restored command Stop',()=>row.querySelector('.abele-obsidian-icon[aria-label=Stop]'));stop.click();return true;"
    )
    await capture(
      'reloaded-stopped',
      browser(
        "const row=await until('restored run after cancellation',()=>visible('.abele-chat-run-row[data-run-ids]').find(el=>el.getAttribute('data-run-ids')===window.__sampleRestoredRun&&!el.querySelector('.abele-obsidian-icon[aria-label=Stop]')));await openDetails(row);await until('cancelled command receipt',()=>[...row.querySelectorAll('pre')].some(el=>el.textContent.includes('cancelled')));return true;"
      )
    )
  } finally {
    await browser(
      `${closeFileTabs}if(session){session.abort();await chats.closeTab(session.id)}if(app.vault.getAbstractFileByPath(path))await T.ChatStorage.getInstance().deleteChat(path);delete window.__sampleNodeActionTurn;delete window.__sampleRestoredRun;return true;`
    ).catch(() => {})
  }
}
