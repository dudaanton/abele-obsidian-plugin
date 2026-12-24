/**
 * What an agent may reach follows a file or folder that is renamed.
 *
 * Access names files by path. Left alone, a rename would cut the chat off from the note it is
 * about, and hand it whatever is later created under the old name. Open chats and the agents
 * change at once, before the call that made the rename goes on. Saved chats are not read: the
 * rename is written down, and each follows when it is opened (`accessRenames`).
 */
import { AbeleConfig } from '@/services/AbeleConfig'
import { recordAccessRename } from './accessRenames'
import { AgentRegistry } from './agents/AgentRegistry'
import { followRenameInOpenScopes, renamedScope } from './scopeEntries'

/**
 * A name Obsidian does not show. Sync moves a note through such a name to put a new version of it
 * in place; the note itself has gone nowhere, and access stays with its name.
 */
const isHidden = (path: string): boolean => path.split('/').some((part) => part.startsWith('.'))

/** Open chats, running delegates, the agents' own access and the record. Synchronous on purpose. */
export function followScopeRename(from: string, to: string): void {
  if (isHidden(from) || isHidden(to)) return
  recordAccessRename(from, to)
  // Agents first: a chat that chose nothing of its own mirrors its agent, and must go on doing so.
  const registry = AgentRegistry.getInstance()
  let changed = false
  for (const agent of registry.list({ includeUtility: true, includeNode: true })) {
    const scope = renamedScope(agent.scope, from, to)
    if (scope === agent.scope) continue
    registry.update(agent.id, { scope })
    changed = true
  }
  if (changed)
    void AbeleConfig.getInstance()
      .saveSettings()
      .catch((error) => console.error('[Abele] Agent access rename was not saved', error))
  followRenameInOpenScopes(from, to)
}
