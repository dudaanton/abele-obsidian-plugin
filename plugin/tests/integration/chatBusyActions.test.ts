/**
 * Branch, repeat and retry while the agent is busy.
 *
 * They used to do nothing and say nothing, which reads as broken. The tree is still not moved
 * under a turn in progress, but the person is told why.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { Notice } from 'obsidian'
import { ChatSession } from '@/ai/ChatSession'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS } from '@/ai/types'
import { useVault } from '../helpers/testEnv'
import { deferred } from '../helpers/deferred'

let session: ChatSession

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  session = new ChatSession(ChatService.getInstance())
  vi.spyOn(session, 'save').mockResolvedValue(undefined)
  Notice.shown.length = 0
})

afterEach(() => session.destroy())

describe('while the agent is answering', () => {
  it('refuses to branch, and says so', () => {
    session.isStreaming.value = true

    session.createBranch('m1')

    expect(Notice.shown.join(' ')).toContain('busy')
    expect(Notice.shown.join(' ')).toContain('branch')
  })

  it('refuses to repeat, and says so', () => {
    session.isExecutingTool.value = true

    session.repeatMessage('m1')

    expect(Notice.shown.join(' ')).toContain('repeat')
  })

  it('refuses to retry, and says so', async () => {
    session.isStreaming.value = true

    await session.retryFromMessage('m1')

    expect(Notice.shown.join(' ')).toContain('retry')
  })
})

describe('while the chat is being summarised', () => {
  it.each(['repeat', 'retry'] as const)(
    'refuses to %s, and stays on its branch',
    async (action) => {
      await session.addUserNote('Sample question')
      const leaf = session.branchLeafId
      session.isCompacting.value = true

      if (action === 'repeat') session.repeatMessage(leaf!)
      else await session.retryFromMessage(leaf!)

      expect(Notice.shown.join(' ')).toContain(action)
      expect(session.branchLeafId).toBe(leaf)
      expect(session.queuedMessages.value).toEqual([])
    }
  )

  it('can still be copied into a new chat', async () => {
    await session.addUserNote('Sample question')
    session.isCompacting.value = true
    expect(session.canCloneFromMessage(session.branchLeafId!)).toBe(true)
  })
})

describe('while a sent message is still being prepared', () => {
  it('refuses to branch or switch, and stays on the branch the turn starts from', async () => {
    await session.addUserNote('Sample question')
    const earlier = session.branchLeafId!
    const gate = deferred<never>()
    vi.spyOn(
      session.sending as unknown as { modelMessage(): Promise<never> },
      'modelMessage'
    ).mockReturnValue(gate.promise)
    const turn = session.sendMessage('Sample follow-up', ['sample-image.png'])
    await Promise.resolve()
    const leaf = session.branchLeafId

    expect(session.branchSwitchBlocked).toBe(true)
    session.createBranch(null)
    expect(Notice.shown.join(' ')).toContain('busy')
    expect(session.switchBranch(earlier, false)).toBe(false)
    expect(session.branchLeafId).toBe(leaf)

    gate.reject(new Error('Sample end'))
    await turn.catch(() => {})
    expect(session.branchSwitchBlocked).toBe(false)
  })

  it('takes no note and counts as in a turn until the message has gone', async () => {
    const gate = deferred<never>()
    vi.spyOn(
      session.sending as unknown as { modelMessage(): Promise<never> },
      'modelMessage'
    ).mockReturnValueOnce(gate.promise)
    const turn = session.sendMessage('Sample question', ['sample-image.png'])
    await Promise.resolve()

    expect(session.isMidTurn).toBe(true)
    expect(await session.addUserNote('Sample note')).toBe(false)

    gate.reject(new Error('Sample end'))
    await turn.catch(() => {})
    expect(session.isMidTurn).toBe(false)
  })
})

describe('while nothing is running', () => {
  it('says nothing about being busy', () => {
    session.createBranch('m1')

    expect(Notice.shown).toEqual([])
  })
})
