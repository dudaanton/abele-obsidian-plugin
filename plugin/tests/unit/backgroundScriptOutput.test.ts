import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { App } from 'obsidian'
import {
  attachBackgroundScript,
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'

it('records a gap and a terminal failure when writing script output fails', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const stop = startVaultBackgroundCommands({
    loadLocalStorage: () => 'sample-vault',
    workspace: { containerEl: document.body },
    vault: { on: vi.fn(), offref: vi.fn() },
  } as unknown as App)
  try {
    const tasks = vaultBackgroundCommands()
    await tasks.registerHttp(
      'script',
      'chat',
      { wake: 'output' },
      {
        node: '',
        nodeIdentity: '',
        stream: '',
        path: 'Sample.abchat',
        scriptTool: 'script_sample',
      }
    )
    vi.spyOn(tasks, 'ingest').mockRejectedValueOnce(new Error('sample storage failure'))
    attachBackgroundScript('chat', 'script', async (signal, log) => {
      log('sample output')
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
      return ''
    })
    await vi.waitFor(async () => {
      expect((await tasks.commands('chat'))[0]?.terminal).toEqual({ kind: 'exit', code: 1 })
    })
    expect((await tasks.readCommand('chat', 'script', 0)).record).toMatchObject({ kind: 'gap' })
  } finally {
    stop()
    vi.unstubAllGlobals()
  }
})
