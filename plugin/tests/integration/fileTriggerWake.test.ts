import { scopedVaultWrites } from '@/automations/scopedVaultWrites'
import { TFile, type App } from 'obsidian'
import { expect, it, vi } from 'vitest'

const { wake, getSessionByFile } = vi.hoisted(() => ({
  wake: vi.fn(),
  getSessionByFile: vi.fn(),
}))
vi.mock('@/ai/ChatService', () => ({
  ChatService: { getInstance: () => ({ getSessionByFile, isBackgroundChatOpen: () => true }) },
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

it('attributes referring notes changed by a vault rename', async () => {
  vi.useFakeTimers()
  try {
    const writes = scopedVaultWrites()
    const observed: string[][] = []
    const app = {
      metadataCache: {
        resolvedLinks: { 'referrer.md': { 'old.md': 1 }, 'other.md': { 'elsewhere.md': 1 } },
      },
      vault: {},
      fileManager: {
        renameFile: async () => {
          observed.push(writes.writers('referrer.md'), writes.writers('other.md'))
        },
      },
    } as unknown as App
    await writes
      .forChat(app, ['stable-id'])
      .fileManager.renameFile(Object.assign(new TFile(), { path: 'old.md' }), 'new.md')
    expect(observed).toEqual([['stable-id'], []])
    expect(writes.writers('referrer.md')).toEqual(['stable-id'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(writes.writers('referrer.md')).toEqual([])
  } finally {
    vi.useRealTimers()
  }
})

it('writes the rest of a burst when the app closes in the middle of it', async () => {
  vi.useFakeTimers()
  const handlers = new Map<string, (file: TFile) => void>()
  const save = vi.fn()
  const vault = {
    on: (event: string, handler: (file: TFile) => void) => {
      handlers.set(event, handler)
      return event
    },
    offref: () => {},
  }
  const app = { vault, loadLocalStorage: () => null, saveLocalStorage: save } as unknown as App
  const stop = startVaultFileTriggers(app)
  try {
    vaultFileTriggers().add('sample-chat', ['Sample/'])
    for (const name of ['a', 'b', 'c']) {
      handlers.get('create')!(Object.assign(new TFile(), { path: `Sample/${name}.md` }))
      await vi.advanceTimersByTimeAsync(1)
    }
    window.dispatchEvent(new Event('pagehide'))
    const [key, pending] = save.mock.lastCall!
    expect(key).toBe('abele-file-trigger-pending')
    expect(pending).toHaveLength(3)
  } finally {
    stop()
    vi.useRealTimers()
  }
})
