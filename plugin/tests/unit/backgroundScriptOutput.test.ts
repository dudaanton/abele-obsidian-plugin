import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { App } from 'obsidian'
import {
  attachBackgroundScript,
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'

it('preserves script output without reporting a gap for an ordinary failure', async () => {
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
    attachBackgroundScript('chat', 'script', async (_signal, log) => {
      log('sample output')
      throw new Error('sample failure')
    })
    await vi.waitFor(async () => {
      const [task] = await tasks.commands('chat')
      expect(task.terminal).toEqual({ kind: 'exit', code: 1 })
      expect(task.gap).toBeFalsy()
      expect(await tasks.previewCommand('chat', 'script')).toBe('sample output')
    })
  } finally {
    stop()
    vi.unstubAllGlobals()
  }
})

it.each(['output', 'terminal'])(
  'records a gap and terminal failure after a failed %s write',
  async (failure) => {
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
        if (failure === 'terminal') {
          await new Promise((resolve) => setTimeout(resolve, 1200))
          return ''
        }
        log('sample output')
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        )
        return ''
      })
      await vi.waitFor(
        async () => {
          expect((await tasks.commands('chat'))[0]?.terminal).toEqual({ kind: 'exit', code: 1 })
        },
        { timeout: 5000 }
      )
      expect((await tasks.readCommand('chat', 'script', 0)).record).toMatchObject({ kind: 'gap' })
    } finally {
      stop()
      vi.unstubAllGlobals()
    }
  }
)
