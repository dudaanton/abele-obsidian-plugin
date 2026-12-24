import type { App } from 'obsidian'
import { sha256 } from '@abele/sync-sdk/core'
import { ref } from 'vue'
import { scriptsNeedReview } from './scriptReviewSwitch'

/** Device-local authority, independent of the optional foreign-script setting. */
export const AGENT_SCRIPT_WRITES_KEY = 'abele-agent-script-writes'
const version = ref(0)
interface AgentScriptWrites {
  paths: string[]
  hashes: string[]
  approved: string[]
  chats?: Record<string, string>
}

function state(app: App): AgentScriptWrites {
  const raw: unknown = app.loadLocalStorage(AGENT_SCRIPT_WRITES_KEY)
  if (raw == null) return { paths: [], hashes: [], approved: [] }
  const value = raw as AgentScriptWrites
  if (
    !value ||
    ![value.paths, value.hashes, value.approved].every(
      (list) => Array.isArray(list) && list.every((item) => typeof item === 'string')
    )
  )
    throw new Error('Agent script approvals are unreadable')
  return value
}

function save(app: App, value: AgentScriptWrites): void {
  app.saveLocalStorage(AGENT_SCRIPT_WRITES_KEY, value)
  if (JSON.stringify(app.loadLocalStorage(AGENT_SCRIPT_WRITES_KEY)) !== JSON.stringify(value))
    throw new Error('Agent script approvals were not persisted')
  version.value++
}

/** Whether this version has to be reviewed before it runs; never while the review is off. */
export function agentScriptWaiting(app: App, path: string, hash?: string): boolean {
  return scriptsNeedReview() && agentScriptHeld(app, path, hash)
}

/** What the record says, whether or not the review is on: written by an agent, not approved. */
export function agentScriptHeld(app: App, path: string, hash?: string): boolean {
  void version.value
  const value = state(app)
  return (
    (value.paths.includes(path) || (!!hash && value.hashes.includes(hash))) &&
    (!hash || !value.approved.includes(hash))
  )
}

/** Persist the path hold BEFORE any asynchronous work or filesystem mutation. Hash holds
 * follow copies/renames; path holds also cover mutations whose final bytes are not known yet. */
export async function noteAgentScriptWrite(
  app: App,
  path: string,
  content?: string | ArrayBuffer,
  chatId?: string
): Promise<void> {
  if (!path.endsWith('.js')) return
  const before = state(app)
  if (!before.paths.includes(path)) save(app, { ...before, paths: [...before.paths, path] })
  if (content === undefined) return
  const hash = await sha256(
    typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content)
  )
  // Re-read after hashing: concurrent writes and owner decisions must not be lost.
  const current = state(app)
  const key = `${path}\0${hash}`
  save(app, {
    ...current,
    hashes: current.hashes.includes(hash) ? current.hashes : [...current.hashes, hash],
    ...(chatId ? { chats: { ...current.chats, [key]: chatId } } : {}),
  })
}

/** Only an owner authoring/review site, or an explicitly authorized script run, calls this. */
export function confirmAgentScript(app: App, hash: string): void {
  const value = state(app)
  if (!value.approved.includes(hash)) save(app, { ...value, approved: [...value.approved, hash] })
}

/** Presentation provenance only: never grants execution authority. */
export function agentScriptChat(app: App, path: string, hash?: string): string | undefined {
  void version.value
  if (!hash) return undefined
  const chat = state(app).chats?.[`${path}\0${hash}`]
  return typeof chat === 'string' && chat ? chat : undefined
}
