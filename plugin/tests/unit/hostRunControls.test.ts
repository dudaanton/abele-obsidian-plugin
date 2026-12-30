import { expect, it, vi } from 'vitest'
import { ChatTurn } from '@/ai/session/ChatTurn'
import { attachHostRunControl, hostRunControl } from '@/ai/tools/node/hostRunControls'
import type { ChatMessage } from '@/ai/types'

it('keeps Stop on a quiet background command after tool completion replaces the row', async () => {
  let row: ChatMessage = {
    id: 'sample-row',
    role: 'tool-call',
    content: '',
    timestamp: 1,
    toolCallId: 'sample-call',
    toolName: 'host_command_run',
  }
  const stop = vi.fn(async () => {})
  attachHostRunControl(row, { startedAt: 1, stop })
  const turn = {
    transcript: {
      updateChatMessage(
        predicate: (row: ChatMessage) => boolean,
        update: (row: ChatMessage) => ChatMessage
      ) {
        if (predicate(row)) row = update(row)
      },
    },
  } as unknown as ChatTurn
  ChatTurn.prototype.handleAgentEvent.call(turn, {
    type: 'tool_end',
    toolName: 'host_command_run',
    toolCallId: 'sample-call',
    result: { content: [{ type: 'text', text: 'running' }], details: {} },
    isError: false,
  })
  expect(hostRunControl(row)?.startedAt).toBe(1)
  await hostRunControl(row)?.stop()
  expect(stop).toHaveBeenCalledOnce()
})
