import { expect, it } from 'vitest'
import { setTimeout as delay } from 'node:timers/promises'
import { evalLong, reloadApp } from './helpers/obsidianCli'
import { PAIRED_PRELUDE, startPairedNode } from './helpers/pairedNode'
import { targets } from './helpers/target'

targets('desktop', 'phone')

it('settles a restored chat whose turn finished while Obsidian was away', async () => {
  const node = await startPairedNode()
  const restore = async () => {
    const started = performance.now()
    const before = { ...node.traffic }
    try {
      await node.restoreTransport()
    } finally {
      console.info('Node restart transport restore', {
        elapsedMs: Math.round(performance.now() - started),
        up: node.traffic.up - before.up,
        down: node.traffic.down - before.down,
      })
    }
  }
  try {
    const title = 'Sample restart session'
    const session = await node.session(title)
    const key = await node.open(session, title)
    const prelude = `${PAIRED_PRELUDE}
      const presenter = () => chats.getNodeSession(${JSON.stringify(key)});
    `
    await evalLong(`(async () => {
      ${prelude}
      await presenter().send('pause 15000');
      await until(() => presenter().isStreaming.value, 'Turn started');
      return 'running';
    })()`)
    const disconnectedAt = Date.now()
    node.disconnect()
    await reloadApp()
    const offline = await evalLong(`(async () => {
      ${prelude}
      await until(() => presenter()?.projection.value.activeRuns.length, 'Cached turn restored');
      return presenter().isStreaming.value ? 'running' : presenter().state.value;
    })()`)
    // Let the fixture finish before the restored client can replay the journal.
    await delay(Math.max(0, disconnectedAt + 15000 - Date.now()))
    node.reconnect()
    await restore()
    await evalLong(
      `(async () => {
      ${prelude}
      await until(() => presenter()?.state.value === 'idle' &&
        presenter().messages.value.filter(m => m.content === 'after-pause').length === 1,
        'Final answer and idle state');
      return 'settled';
    })()`,
      60000
    )
    expect(offline).toBe('offline')

    // Keep the node reachable throughout this reload and let the turn finish normally.
    await evalLong(`(async () => {
      ${prelude}
      await presenter().send('pause 20000');
      await until(() => presenter().isStreaming.value, 'Reachable turn started');
      return 'running';
    })()`)
    await reloadApp()
    await restore()
    await evalLong(`(async () => {
      ${prelude}
      await chats.revealSidebar({focus:false});
      await until(() => presenter()?.state.value === 'idle' &&
        !presenter().isStreaming.value &&
        presenter().projection.value.activeRuns.length === 0 &&
        presenter().messages.value.filter(m => m.content === 'after-pause').length === 2 &&
        chat() && !chat().querySelector('.abele-ai-chat__typing, .abele-chat-input__stop'),
        'Reachable turn finished after reload');
      return 'settled';
    })()`)

    await evalLong(`(async () => {
      ${prelude}
      await presenter().send('slow');
      await until(() => presenter().isStreaming.value, 'Stoppable turn started');
      return 'running';
    })()`)
    await reloadApp()
    await restore()
    await evalLong(`(async () => {
      ${prelude}
      await chats.revealSidebar({focus:false});
      const stop = await until(() => presenter()?.isStreaming.value &&
        chat()?.querySelector('.abele-chat-input__stop'), 'Restored Stop button');
      stop.click();
      await until(() => presenter().projection.value.activeRuns.length === 0, 'Turn stopped');
      return 'stopped';
    })()`)
  } finally {
    await node.close()
  }
}, 240000)
