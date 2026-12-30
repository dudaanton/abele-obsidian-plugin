import type { ChatMessage } from './types'

export const canOwnNodeCard = (message: ChatMessage): boolean =>
  ['node_delegate', 'node_command_run', 'node_git_integrate'].includes(message.toolName ?? '') ||
  !!message.nodeCommandOperation

/** Index raw session snapshots before views attach dependencies to archived messages. */
export function indexChatNavigation(all: ChatMessage[], path: ChatMessage[]) {
  const helpers: number[] = [],
    cards: number[] = []
  let hasHostRuns = false
  for (let index = 0; index < all.length; index++) {
    const message = all[index]
    if (message.subAgentRun) helpers.push(index)
    if (
      !hasHostRuns &&
      (message.toolName === 'host_command_run' || message.toolName === 'node_command_run')
    )
      hasHostRuns = message.hostOperation?.kind === 'run' && !message.hostOperation.terminal
  }
  for (let index = 0; index < path.length; index++)
    if (canOwnNodeCard(path[index])) cards.push(index)
  return { all, path, helpers, cards, hasHostRuns }
}
