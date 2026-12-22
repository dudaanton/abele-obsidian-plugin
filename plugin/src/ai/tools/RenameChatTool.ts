import type { ChatSession } from '../ChatSession'
import type { AgentTool } from '../client'

export function validateChatTitle(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Provide a non-empty chat title')
  const title = input.trim()
  if (/[\p{Cc}\u2028\u2029]/u.test(input) || new TextEncoder().encode(title).length > 180)
    throw new Error('Use a single-line title of at most 180 UTF-8 bytes')
  return title
}

export function createRenameChatTool(
  owner?: ChatSession,
  rename?: (title: string, signal?: AbortSignal) => Promise<void>
): AgentTool {
  return {
    name: 'rename_chat',
    label: 'Rename chat',
    description: 'Set the title of this chat. The title is saved as a manual rename.',
    parameters: {
      type: 'object',
      properties: { title: { type: 'string' } },
      required: ['title'],
      additionalProperties: false,
    },
    execute: async (_id, params, signal, ctx) => {
      const session = owner ?? ctx?.session
      const title = validateChatTitle(params.title)
      if (rename) await rename(title, signal)
      else if (session?.canRenameChat) {
        if (title === session.titleForRename) throw new Error('This chat already has that title')
        await session.renameChat(title, signal)
      } else throw new Error('This chat cannot be renamed')
      return { content: [{ type: 'text', text: 'Chat renamed.' }] }
    },
  }
}
