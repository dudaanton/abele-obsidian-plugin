import { expect } from 'vitest'
import { dirname, join } from 'node:path'
import { hostAccessProbe } from './hostAccessProbe'
import { startNodeAgentTurn, type NodeAgentTurn } from './nodeAgentTurn'
import { modalDismiss } from './modalDismiss'
import { openChatSetup } from '../../helpers/chatProbeInteractions'

export async function nodeWholeComputerScenario(
  state: string,
  {
    evalLong,
    reloadApp,
    shot,
    processAlive,
  }: {
    evalLong(script: string, timeout?: number): Promise<string>
    reloadApp(script: string): Promise<void>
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
    await capture(
      'access',
      browser(
        `await until(()=>visible('[role="checkbox"]').find(el=>el.getAttribute('aria-label')?.startsWith('Whole computer')&&el.getAttribute('aria-checked')==='true'));return true;`
      )
    )
    await dismiss()
    await browser("session.permissionMode.value='confirm-all';return true;")

    await start('node_edit', { path, old_text: 'Sample project', new_text: 'Sample edited file' })
    await capture(
      'diff-approval',
      browser(
        "await until(()=>visible('pre').find(el=>el.textContent.includes('+Sample edited file')));return true;"
      )
    )
    await approve()
    const edited = await capture('edited', finish())
    expect(edited.error, JSON.stringify(edited)).toBeUndefined()
    expect(JSON.parse(edited.calls[0].result).change_id).toBeTruthy()
    await capture(
      'file-link',
      browser(
        "const link=await until(()=>visible('[role=link]').find(el=>el.getAttribute('title')?.endsWith('sample.txt')));link.click();await until(()=>visible('textarea').find(el=>el.value.includes('Sample edited file')));return true;"
      )
    )
    await dismiss()
    await browser("session.permissionMode.value='allow-all';return true;")

    await start('node_command_run', {
      cwd,
      command: 'printf "sample-first\\n"; sleep 3; printf "sample-second\\n"; sleep 8',
      justification: 'Check ordered output.',
    })
    await capture(
      'running',
      browser(
        "await until(()=>visible('pre').find(el=>el.textContent.includes('sample-first')));return true;"
      )
    )
    await browser(
      'window.__sampleClock=Date.now;Date.now=()=>window.__sampleClock()+121000;return true;'
    )
    await capture(
      'growing',
      browser(
        "await until(()=>visible('pre').find(el=>el.textContent.includes('sample-second')));return true;"
      )
    )
    await browser('Date.now=window.__sampleClock;delete window.__sampleClock;return true;')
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
      'failed',
      browser(
        "await until(()=>visible('pre').some(el=>el.textContent.includes('sample hook final line'))&&visible('pre').some(el=>/exit_code[^0-9]+1/.test(el.textContent)));return true;"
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
      "const stop=await until(()=>button('Stop',visible('.abele-chat-msg__detail-row').find(el=>el.querySelector('button')?.textContent.trim()==='Stop')||document));stop.click();return true;"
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
          "return Number(await until(()=>visible('pre').map(el=>/sample pid ([0-9]+)/.exec(el.textContent)?.[1]).find(Boolean)));"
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
        "await until(()=>visible('pre').some(el=>el.textContent.includes('sample before reload')));session.markDirty();await session.flush();return true;"
      )
    )
    await reloadApp('location.reload()')
    await capture(
      'reloaded-running',
      browser(
        "await chats.openChatFile(app.vault.getAbstractFileByPath(path));await chats.revealSidebar({focus:false});await until(()=>visible('pre').some(el=>el.textContent.includes('sample after reload'))&&button('Stop'));return true;"
      )
    )
    await browser("button('Stop').click();return true;")
    await capture(
      'reloaded-stopped',
      browser(
        "await until(()=>visible('pre').some(el=>el.textContent.includes('cancelled')));return true;"
      )
    )
  } finally {
    await browser(
      'if(window.__sampleClock){Date.now=window.__sampleClock;delete window.__sampleClock}if(session){session.abort();await chats.closeTab(session.id)}if(app.vault.getAbstractFileByPath(path))await T.ChatStorage.getInstance().deleteChat(path);delete window.__sampleNodeActionTurn;return true;'
    ).catch(() => {})
  }
}
