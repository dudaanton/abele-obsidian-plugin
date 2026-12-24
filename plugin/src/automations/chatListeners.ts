import type { ToolMode } from '@/ai/types'
import { backgroundCommandEntries, vaultBackgroundCommands } from './VaultBackgroundCommands'

type ListenerTask = (typeof backgroundCommandEntries.value)[number]

const listenersOf = (chat: string | undefined): ListenerTask[] =>
  chat
    ? backgroundCommandEntries.value.filter(
        (task) => task.listener && task.chat === chat && !task.command?.stopRequested
      )
    : []

/** States a listener rests in until the person or a restart picks it up again. */
const RESTING = new Set(['paused', 'listener_attention', 'listener_branch'])

/** The script tools whose listener is running in this chat; one that retries still runs. */
export const listeningTools = (chat: string | undefined): ReadonlySet<string> =>
  new Set(
    listenersOf(chat)
      .filter((task) => !RESTING.has(task.observedState ?? ''))
      .map((task) => task.command?.scriptTool ?? '')
      .filter(Boolean)
  )

/** Stops this chat's listeners whose script was just switched off, without waiting for a poll. */
export async function stopSwitchedOffListeners(
  chat: string | undefined,
  modes: Record<string, ToolMode>
): Promise<void> {
  for (const task of listenersOf(chat))
    if (modes[task.command?.scriptTool ?? ''] === 'off')
      await vaultBackgroundCommands().stopCommand(task.chat, task.id)
}
