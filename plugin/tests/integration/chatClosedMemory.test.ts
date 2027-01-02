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
