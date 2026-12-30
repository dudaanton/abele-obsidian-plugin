import { ScopeResolver } from './ScopeResolver'
import type { ChatSession } from './ChatSession'
import type { App } from 'obsidian'
import { GlobalStore } from '@/stores/GlobalStore'

/** Call-local identity: concurrent chats must never share an active scope or session. */
export interface ToolContext {
  scope: ScopeResolver
  session?: ChatSession
  agentId?: string
  /** The conversation without a chat session here that may answer the forms of scripts it runs. */
  formOwner?: string
  skillCeiling?: ReadonlySet<string>
  interactive: boolean
  /** A person approved this particular call. */
  approved?: boolean
  listenerRevision?: string
  listenerPath?: string
  /**
   * The version of the file the read guard accepted for this call, null when it found no such
   * file. Set only for a call the guard judges; the tool compares it with the text it writes over.
   */
  seenHash?: string | null
  /** Bindings captured by the owner-approved download call. */
  downloadKeyConsent?: import('./tools/secretUtils').DownloadKeyApproval
  /** Original host and live invocation/write validity, currently consumed by create-only ZIP. */
  app?: App
  validateWrite?: () => void
  /** Presentation evidence for the file call's resolved place; grants no access. */
  onNodeFileTarget?: (target: import('./nodeScope').NodeScopeTarget) => void
  onNodeCommandProgress?: (output: string, stop?: () => Promise<void>) => void
  /** An external durable conversation host owns local sub-run admission. */
  delegate?: (
    id: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<import('./client').AgentToolResult>
}

/** The invocation's owned file facade; direct callers use the ordinary host. */
export function appOf(ctx?: ToolContext): App {
  return ctx?.app ?? GlobalStore.getInstance().app
}

/** Direct script tool calls retain the plugin's default scope; chats always pass their own. */
export function scopeOf(ctx?: ToolContext): ScopeResolver {
  return ctx?.scope ?? ScopeResolver.getInstance()
}
