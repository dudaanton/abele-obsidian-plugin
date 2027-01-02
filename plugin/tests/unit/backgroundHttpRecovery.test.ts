import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { App } from 'obsidian'
import { finishHttp } from '@/automations/runBackgroundHttp'
import {
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'

it('settles a one-shot HTTP task after a failed final write while its chat is closed', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const stop = startVaultBackgroundCommands(
    {
      loadLocalStorage: () => 'sample-vault',
      workspace: { containerEl: document.body },
      vault: { on: vi.fn(), offref: vi.fn() },
    } as unknown as App,
    () => false
  )
  try {
    const tasks = vaultBackgroundCommands()
    await tasks.registerHttp(
      'request',
      'chat',
      { wake: 'completion' },
      {
        node: '',
        nodeIdentity: '',
        stream: '',
        path: 'Sample.abchat',
        http: {},
      }
    )
    await tasks.pauseChat('chat')
    vi.spyOn(tasks, 'ingest').mockRejectedValueOnce(new Error('sample storage failure'))
    await expect(finishHttp(tasks, 'request', 0)).rejects.toThrow('sample storage failure')
    await vi.waitFor(
      async () => {
        expect((await tasks.commands('chat'))[0]?.terminal).toEqual({ kind: 'exit', code: 1 })
      },
      { timeout: 5000 }
    )
    expect((await tasks.readCommand('chat', 'request', 0)).record).toMatchObject({ kind: 'gap' })
    expect(await tasks.claim('chat')).toBeUndefined()
  } finally {
    stop()
    vi.unstubAllGlobals()
  }
})
