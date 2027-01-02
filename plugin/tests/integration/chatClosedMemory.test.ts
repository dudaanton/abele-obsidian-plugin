import { computed } from 'vue'
import { attachHostRunObservation, hostRunObservation } from '@/ai/tools/node/hostRunControls'
import { expect, it, vi } from 'vitest'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'

it('collects a compacted chat and its transcript after closing the tab', async () => {
  const { setFlagsFromString } = await import('node:v8')
  const { runInNewContext } = await import('node:vm')
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, chatFolder: 'SampleChats', chatHistory: [] }
  await app.vault.createFolder('SampleChats')
  const service = ChatService.getInstance()
  try {
    const closed = await (async () => {
      const refs: WeakRef<object>[] = []
      let file
      for (let round = 0; round < 3; round++) {
        const id = service.createTab()
        const session = service.getSession(id)!
        if (file) {
          await session.load(file)
          await session.ensureCompleteHistory()
        }
        await session.addUserNote('Sample opening')
        session.rememberInternal({ role: 'user', content: 'Sample opening', timestamp: round })
        const row = {
          id: 'sample-run-' + round,
          role: 'tool-call' as const,
          timestamp: round,
          content: '',
          toolName: 'node_command_run',
          toolResult: 'Sample result',
        }
        session.appendChatMessage(row)
        attachHostRunObservation(row, { state: 'exited', output: 'Sample output' })
        expect(computed(() => hostRunObservation(row)?.output).value).toBe('Sample output')
        refs.push(new WeakRef(row))
        session.applyCompactSummary('Sample summary')
        session.updateVisibleMessages()
        await session.saveForRelease()
        file = session.currentChatFile.value!
        refs.push(new WeakRef(session), new WeakRef(session.allChatMessages))
        await service.closeTab(id)
        expect(session.isDestroyed).toBe(true)
      }
      return refs
    })()
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      collect()
    }
    expect(closed.map((ref) => ref.deref() === undefined)).toEqual(Array(9).fill(true))
  } finally {
    service.destroy()
  }
})

it('closes and keeps the transcript when persisting a watch pause fails', async () => {
  const app = useVault([])
  const config = AbeleConfig.getInstance()
  config.ai = { ...DEFAULT_AI_SETTINGS, chatFolder: 'SampleChats', chatHistory: [] }
  await app.vault.createFolder('SampleChats')
  const service = ChatService.getInstance()
  const { startVaultFileTriggers, vaultFileTriggers } = await import(
    '@/automations/VaultFileTriggers'
  )
  const stop = startVaultFileTriggers(app as never)
  try {
    const id = service.createTab()
    const session = service.getSession(id)!
    await session.addUserNote('Sample opening')
    await session.saveForRelease()
    const path = session.currentChatFile.value!.path
    vaultFileTriggers().add(path, ['sample.md'])
    const pause = vi.spyOn(vaultFileTriggers(), 'pauseChat').mockImplementationOnce(() => {
      throw new Error('Sample storage failure')
    })
    await service.closeTab(id)
    expect(pause).toHaveBeenCalledWith(path)
    expect(service.tabOrder.value).not.toContain(id)
    expect(app.vault.getAbstractFileByPath(path)).toBeTruthy()
    expect(session.isDestroyed).toBe(true)
  } finally {
    stop()
    service.destroy()
  }
})

it('keeps file watches active when saving refuses a close', async () => {
  const app = useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS, chatFolder: 'SampleChats' }
  await app.vault.createFolder('SampleChats')
  const service = ChatService.getInstance()
  const { startVaultFileTriggers, vaultFileTriggers } = await import(
    '@/automations/VaultFileTriggers'
  )
  const stop = startVaultFileTriggers(app as never)
  try {
    const id = service.createTab()
    const session = service.getSession(id)!
    await session.addUserNote('Sample opening')
    await session.saveForRelease()
    const path = session.currentChatFile.value!.path
    vaultFileTriggers().add(path, ['sample.md'])
    vi.spyOn(session, 'saveForRelease').mockRejectedValueOnce(new Error('Sample save refusal'))
    await expect(service.closeTab(id)).rejects.toThrow('Sample save refusal')
    expect(service.tabOrder.value).toContain(id)
    expect(vaultFileTriggers().list(path)[0].paused).toBeFalsy()
  } finally {
    stop()
    service.destroy()
  }
})

it('allows background work in a discussion or a workspace file presentation without a chat tab', () => {
  const app = useVault([])
  const service = ChatService.getInstance()
  Object.assign(app.workspace, {
    iterateAllLeaves: (visit: (leaf: unknown) => void) => {
      visit({ getViewState: () => ({ state: { file: 'SampleChats/presented.abchat' } }) })
    },
  })
  try {
    expect(service.tabOrder.value).toEqual([])
    expect(service.isBackgroundChatOpen('SampleChats/presented.abchat')).toBe(true)
    expect(service.isBackgroundChatOpen('SampleChats/discussion.abcomment')).toBe(true)
    expect(service.isBackgroundChatOpen('SampleChats/closed.abchat')).toBe(false)
  } finally {
    service.destroy()
  }
})
