/**
 * What an agent may reach follows a file or folder that is renamed.
 *
 * Access names files by path. Left alone, a rename would cut the chat off from the note it is
 * about, and hand it whatever is later created under the old name. Open chats and the agents
 * change at once, before the call that made the rename goes on; saved chats after it.
 */
import type { TFile } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { AgentRegistry } from './agents/AgentRegistry'
import { deferRecovery, readMentioning } from './chatCopy'
import { parseChatMetadata, serializeMetadata } from './ChatLog'
import { ChatService } from './ChatService'
import { ChatStorage } from './ChatStorage'
import { CommentService } from './CommentService'
import type { ChatSession } from './ChatSession'
import type { ChatMetadata } from './types'
import { followRenameInOpenScopes, renamedPath, renamedScope } from './scopeEntries'

interface Rename {
  from: string
  to: string
}

/** Open chats, running delegates and the agents' own access. Synchronous on purpose. */
export function followScopeRename(from: string, to: string): void {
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

let waiting: Rename[] = []
let running: Promise<void> | null = null

/** Saved chats. Renames that arrive during a pass share the next one: each pass reads them all. */
export function followSavedScopeRename(from: string, to: string): Promise<void> {
  // A folder announces itself and everything in it; the folder's own rename covers the rest.
  // Only the latest is asked: a file renamed back and forth has to go through every step.
  const last = waiting.at(-1)
  if (!last || renamedPath(from, last.from, last.to) !== to) waiting.push({ from, to })
  running ??= (async () => {
    try {
      while (waiting.length) await pass(waiting.splice(0))
    } finally {
      running = null
    }
  })()
  return running
}

function follow(metadata: ChatMetadata, renames: Rename[]): ChatMetadata {
  const apply = <T extends ChatMetadata['scopeEntries']>(scope: T): T =>
    scope &&
    (renames.reduce((entries, { from, to }) => renamedScope(entries, from, to), scope) as T)
  const scope = apply(metadata.overrides?.scope)
  const scopeEntries = apply(metadata.scopeEntries)
  if (scope === metadata.overrides?.scope && scopeEntries === metadata.scopeEntries) return metadata
  return {
    ...metadata,
    ...(scopeEntries ? { scopeEntries } : {}),
    ...(scope ? { overrides: { ...metadata.overrides, scope } } : {}),
  }
}

async function pass(renames: Rename[]): Promise<void> {
  const { app } = GlobalStore.getInstance()
  const open = (path: string): ChatSession | undefined =>
    ChatService.getInstance().getSessionByFile(path) ??
    [...CommentService.getInstance().sessions.values()].find(
      (session) => session.currentChatFile.value?.path === path
    )
  const one = async (file: TFile): Promise<void> => {
    // An open chat has followed already, and writes its own file.
    if (open(file.path) || (await deferRecovery(app, file))) return
    const text = await readMentioning(app, file, ...renames.map((rename) => rename.from))
    if (text === null) return
    const metadata = parseChatMetadata(text)
    if (!metadata || follow(metadata, renames) === metadata) return
    await ChatStorage.getInstance().transformDiscussion(
      file,
      (content) => {
        const current = parseChatMetadata(content)
        if (!current) return content
        const next = follow(current, renames)
        return next === current ? content : content + serializeMetadata(next, current)
      },
      () => {
        if (open(file.path)) throw new Error('The chat was opened while its access was updated')
      }
    )
  }
  for (const file of app.vault.getFiles()) {
    if (file.extension !== 'abchat') continue
    // One chat that cannot follow is asked for approval again; the rest still follow.
    await one(file).catch((error) => {
      console.error('[Abele] Chat access did not follow a rename', file.path, error)
      const session = open(file.path)
      for (const { from, to } of session ? renames : []) session.followScopeRename(from, to)
    })
  }
}
