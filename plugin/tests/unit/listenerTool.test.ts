import { expect, it, vi } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import type { App } from 'obsidian'
import type { ToolContext } from '@/ai/toolContext'
import { createBackgroundTaskTool } from '@/ai/tools/BackgroundTaskTools'
import {
  hasRunningListener,
  startVaultBackgroundCommands,
  vaultBackgroundCommands,
} from '@/automations/VaultBackgroundCommands'
import { ScriptService, type ExecuteOptions } from '@/scripting/ScriptService'

it('starts only for the approving chat and keeps two copies of one script independent', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  const app = {
    loadLocalStorage: () => null,
    saveLocalStorage: vi.fn(),
    workspace: { containerEl: document.body },
    vault: { on: vi.fn(), offref: vi.fn() },
  } as unknown as App
  const stop = startVaultBackgroundCommands(app, () => false)
  const service = {
    get: () => undefined,
    getEnabledToolScripts: () => [
      { path: 'sample.js', hash: 'approved', source: 'sample', meta: { name: 'Sample' } },
    ],
    execute: vi.fn(async (_path: string, _params: unknown, opts: ExecuteOptions) => {
      const call = opts.background!.listener!
      if (call.cursor)
        return new Promise<string>((_, reject) => {
          opts.signal!.addEventListener('abort', () => reject(new Error('Stopped')), { once: true })
        })
      return JSON.stringify({
        cursor: call.params.key,
        items: [{ id: 'one', data: call.params.key }],
        more: true,
      })
    }),
  }
  vi.spyOn(ScriptService, 'getInstance').mockReturnValue(service as unknown as ScriptService)
  const context = (chat: string) =>
    ({
      interactive: true,
      approved: true,
      app,
      agentId: 'sample',
      session: {
        kind: 'chat',
        delegationParentId: chat,
        branchLeafId: 'sample',
        branchSelectionVersion: 0,
        currentChatFile: { value: { path: chat } },
        getToolMode: () => 'ask',
        toolModes: { value: {} },
        ownsBackgroundBranch: () => true,
        ensureDelegationParentId: async () => chat,
        saveForRelease: async () => {},
      },
    }) as unknown as ToolContext
  const tool = createBackgroundTaskTool()
  const start = (chat: string, approved = true) =>
    tool.execute(
      'call',
      { action: 'start_listener', script: 'sample.js', params: { key: chat } },
      undefined,
      { ...context(chat), approved, listenerRevision: 'approved' }
    )
  try {
    await expect(
      tool.execute('changed', { action: 'start_listener', script: 'sample.js' }, undefined, {
        ...context('c'),
        listenerRevision: 'old',
      } as ToolContext)
    ).rejects.toThrow('changed')
    await expect(start('a', false)).rejects.toThrow('approval')
    await Promise.all([start('a'), start('b')])
    expect(hasRunningListener('a')).toBe(true)
    const trust = vi.spyOn(await import('@/scripting/ScriptTrust'), 'noteLocalScriptWrite')
    vi.spyOn(
      await import('@/scripting/trust/agentScriptWrites'),
      'agentScriptWaiting'
    ).mockReturnValue(true)
    await expect(start('a')).rejects.toThrow('already')
    expect(trust).not.toHaveBeenCalled()
    const tasks = vaultBackgroundCommands()
    await vi.waitFor(() => expect(service.execute).toHaveBeenCalledTimes(4))
    const [a] = await tasks.commands('a')
    const [b] = await tasks.commands('b')
    expect(a.id).not.toBe(b.id)
    expect(a.listener?.received).toBe('a')
    expect(b.listener?.received).toBe('b')
    expect((await tasks.claim('a'))?.external).toEqual([{ id: 'one', data: 'a' }])
    expect((await tasks.claim('b'))?.external).toEqual([{ id: 'one', data: 'b' }])
    const cancel = (task_id: string) =>
      tool.execute('stop', { action: 'stop', task_id }, undefined, context('a'))
    await expect(cancel(b.id)).rejects.toThrow('Unknown')
    await cancel(a.id)
    expect(hasRunningListener('a')).toBe(false)
    expect((await tasks.commands('a'))[0].listener?.autoStart).toBe(false)
    expect((await tasks.commands('b'))[0].command?.stopRequested).toBeUndefined()
    expect(service.execute.mock.calls.filter(([, , opts]) => opts.signal?.aborted)).toHaveLength(2)
  } finally {
    stop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
