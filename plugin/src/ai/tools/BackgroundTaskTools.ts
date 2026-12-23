import { t } from '@/i18n'
import { z } from 'zod'
import type { ChatSession } from '../ChatSession'
import type { AgentTool } from '../client'
import { requireNodeActionPermission } from '../nodeActionPermissions'
import { vaultBackgroundCommands } from '@/automations/VaultBackgroundCommands'
import { backgroundPolicy } from './backgroundPolicy'
import { requireDelegationScope } from './node/delegationScope'

const options = z.object({
  action: z.enum(['list', 'read', 'watch', 'stop']),
  task_id: z.string().optional(),
  after: z.number().int().nonnegative().optional(),
  offset: z.number().int().nonnegative().default(0),
  background: backgroundPolicy.optional(),
})

export function createBackgroundTaskTool(owner?: ChatSession): AgentTool {
  return {
    name: 'manage_background_tasks',
    label: t('settings.metadata.manageBackgroundTasks'),
    category: 'Nodes',
    description:
      'List this chat’s background commands. Read untrusted output using the returned through and offset to continue. Watch changes future wake filters. Stop requests cancellation of one task.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'watch', 'stop'] },
        task_id: { type: 'string' },
        after: { type: 'integer' },
        offset: { type: 'integer' },
        background: {
          type: 'object',
          properties: {
            wake: { type: 'string', enum: ['completion', 'output'] },
            contains: { type: 'string', maxLength: 256 },
            stream: { type: 'string', enum: ['stdout', 'stderr', 'both'] },
          },
        },
      },
      required: ['action'],
    },
    execute: async (call, input, signal, context) => {
      const session = context?.session ?? owner
      const chat = session?.delegationParentId
      if (!session || !chat || signal?.aborted)
        throw new Error('Background tasks require their owning chat')
      const { action, task_id, after, offset, background } = options.parse(input)
      const registry = vaultBackgroundCommands()
      const tasks = await registry.commands(chat)
      if (signal?.aborted || session.delegationParentId !== chat)
        throw new Error('Background task call was interrupted')
      const allowed = tasks.filter(({ command }) => {
        if (!command || !session.ownsBackgroundBranch(command.branchAnchor)) return false
        if (command.http) return session.getToolMode('fetch') !== 'off'
        if (command.scriptTool) return session.getToolMode(command.scriptTool) !== 'off'
        try {
          requireDelegationScope(
            session,
            command.nodeIdentity,
            command.project,
            command.workspace,
            command.worktree
          )
          return true
        } catch {
          return false
        }
      })
      const result = (value: unknown) => ({
        content: [{ type: 'text' as const, text: JSON.stringify(value) }],
      })
      if (action === 'list')
        return result(
          allowed.map(({ id, terminal, command, observedState, gap, unread }) => ({
            task_id: id,
            source: command?.scriptTool ? 'script' : command?.http ? 'http' : 'node',
            state: terminal
              ? 'finished'
              : command?.stopRequested
                ? 'stopping'
                : (observedState ??
                  (command?.scriptTool
                    ? 'waiting_for_script'
                    : command?.http
                      ? 'waiting_for_http'
                      : 'waiting_for_node')),
            exit_code: terminal?.code,
            gap: gap ?? false,
            unread,
          }))
        )
      if (!task_id || !allowed.some(({ id }) => id === task_id))
        throw new Error('Unknown background task')
      if (action === 'read') {
        const page = await registry.readCommand(chat, task_id, after, offset, call)
        return {
          ...result(page),
          details: { backgroundOutputReference: { task_id, after, offset } },
        }
      }
      const source = allowed.find(({ id }) => id === task_id)?.command
      if (!source?.http && !source?.scriptTool)
        requireNodeActionPermission(session, 'node_command_cancel', context?.approved === true)
      if (action === 'stop') await registry.stopCommand(chat, task_id)
      else {
        if (session.isAutomaticTurn || !background)
          throw new Error('A human turn and wake policy are required')
        await registry.watchCommand(chat, task_id, background)
      }
      return result({ task_id, action })
    },
  }
}
