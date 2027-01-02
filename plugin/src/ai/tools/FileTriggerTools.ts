import type { ChatSession } from '../ChatSession'
import type { AgentTool } from '../client'
import { vaultFileTriggers } from '@/automations/VaultFileTriggers'

function chatPath(session: ChatSession | undefined): string {
  const path = session?.kind !== 'run' && session?.currentChatFile.value?.path
  if (!path) throw new Error('File triggers require a saved chat')
  return path
}

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] }
}

export function createFileTriggerTools(owner?: ChatSession): AgentTool[] {
  return [
    {
      name: 'set_file_trigger',
      label: 'Watch files',
      description:
        'Wake this open chat when vault files change. Closing its tab pauses the watches until resumed. Use vault-relative files, folders ending in /, or globs with *, ** and ?. Wakes use this chat’s current vault access.',
      parameters: {
        type: 'object',
        properties: { paths: { type: 'array', items: { type: 'string' } } },
        required: ['paths'],
      },
      execute: async (_id, params, signal, ctx) => {
        signal?.throwIfAborted()
        const paths: unknown = params.paths
        if (
          !Array.isArray(paths) ||
          !paths.every((path): path is string => typeof path === 'string')
        )
          throw new Error('paths must be an array of strings')
        const session = ctx?.session ?? owner
        const chat = chatPath(session)
        return result(vaultFileTriggers().add(chat, paths, session?.fileTriggerOwnerId))
      },
    },
    {
      name: 'manage_file_triggers',
      label: 'Manage file triggers',
      description: 'List this chat’s file triggers, or remove one by its ID.',
      parameters: {
        type: 'object',
        properties: { remove_id: { type: 'string', description: 'Omit to list triggers.' } },
      },
      execute: async (_id, params, signal, ctx) => {
        signal?.throwIfAborted()
        const chat = chatPath(ctx?.session ?? owner)
        const triggers = vaultFileTriggers()
        if (typeof params.remove_id !== 'string') return result(triggers.list(chat))
        return result({ removed: triggers.remove(chat, params.remove_id) })
      },
    },
  ]
}
