import type { ChatMessage } from './types'

export const canOwnNodeCard = (message: ChatMessage): boolean =>
  ['node_delegate', 'node_command_run', 'node_git_integrate'].includes(message.toolName ?? '') ||
  !!message.nodeCommandOperation

/** Index raw session snapshots before views attach dependencies to archived messages. */
export function indexChatNavigation(all: ChatMessage[], path: ChatMessage[]) {
  const helpers: number[] = [],
    cards: number[] = []
  for (let index = 0; index < all.length; index++) if (all[index].subAgentRun) helpers.push(index)
  for (let index = 0; index < path.length; index++)
    if (canOwnNodeCard(path[index])) cards.push(index)
  return { all, path, helpers, cards }
}
