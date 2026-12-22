import { TFile, type App } from 'obsidian'
import { expect, it, vi } from 'vitest'

const { wake, getSessionByFile } = vi.hoisted(() => ({
  wake: vi.fn(),
  getSessionByFile: vi.fn(),
}))
vi.mock('@/ai/ChatService', () => ({
  ChatService: { getInstance: () => ({ getSessionByFile }) },
}))
vi.mock('@/ai/CommentService', () => ({
  CommentService: { getInstance: () => ({ getSessionByFile: () => null }) },
}))
vi.mock('@/services/AbeleConfig', () => ({
  AbeleConfig: { getInstance: () => ({ ai: { enabled: true } }) },
}))
vi.mock('@/ai/chatText', () => ({ isChatLog: () => false }))

import {
  attributeTriggerWrites,
  startVaultFileTriggers,
  vaultFileTriggers,
} from '@/automations/VaultFileTriggers'

it('routes vault changes to the owning chat and suppresses writes through its tool app', async () => {
  vi.useFakeTimers()
  const handlers = new Map<string, (file: TFile) => void>()
  const file = Object.assign(new TFile(), { path: 'Sample/report.md' })
  const vault = {
    on: (event: string, handler: (file: TFile) => void) => {
      handlers.set(event, handler)
      return event
    },
    offref: (event: string) => handlers.delete(event),
    modify: async (target: TFile) => handlers.get('modify')?.(target),
  }
  const app = { vault, loadLocalStorage: () => null, saveLocalStorage: vi.fn() } as unknown as App
  getSessionByFile.mockReturnValue({ wakeForFileTriggers: wake })
  wake.mockImplementation(async (changes) => changes)
  const stop = startVaultFileTriggers(app)
  try {
    vaultFileTriggers().add('sample-chat', ['Sample/'])
    await attributeTriggerWrites(app, 'sample-chat').vault.modify(file, '')
    await vi.advanceTimersByTimeAsync(500)
    expect(wake).not.toHaveBeenCalled()

    await vault.modify(file)
    await vi.advanceTimersByTimeAsync(500)
    expect(getSessionByFile).toHaveBeenCalledExactlyOnceWith('sample-chat')
    expect(wake).toHaveBeenCalledExactlyOnceWith(
      [{ kind: 'modified', path: file.path }],
      expect.any(Object)
    )
  } finally {
    stop()
    vi.useRealTimers()
  }
  expect(handlers.size).toBe(0)
})
