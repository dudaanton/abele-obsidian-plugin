import { answersOnlyScripts } from '../scriptAnswers'
import { COMPACT_CONTEXT, createCompactContextTool } from '../tools/CompactContextTool'
import type { WritableComputedRef, ComputedRef, ShallowRef, Ref } from 'vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { snapshotZipRequest } from '@/archive/vaultZip'
import { GlobalStore } from '@/stores/GlobalStore'
import { UiError, uiMessage } from '@/i18n/streamBErrors'
import { attributeTriggerWrites } from '@/automations/VaultFileTriggers'
import {
  type ToolMode,
  type CommentAnchor,
  type PermissionMode,
  CORE_TOOLS,
  EDIT_SELECTION_TOOL,
  BOOK_READ_TOOLS,
  TOUCHING_TOOLS,
} from '../types'
import { type AgentDefinition, type SessionOverrides, toolDiscoveryMode } from '../agents/types'
import type { nodeScopeEntries } from '../nodeScope'
import type { AgentTool, AgentToolResult } from '../client'
import type { ChatSession, SessionKind } from '../ChatSession'
import type { ScopeResolver } from '../ScopeResolver'
import { type ResultStore, createReadResultTool, READ_RESULT } from '../resultStore'
import type { ToolContext } from '../toolContext'
import type { TurnPolicy } from '../interceptor/turnPolicy'
import type { ReadGuard } from '../readGuard'
import {
  type ToolOffer,
  mergeOpen,
  openSectionsOnPath,
  closedSectionHint,
  offerSections,
  emulatedTools,
  isSectionOpener,
} from '../ToolDiscovery'
import { getPathToLeaf } from '../chatTree'
import {
  alwaysOpenSections,
  LEGACY_NODE_TOOLS,
  nodeSectionLive,
  agentSectionOverrides,
} from '../toolSections'
import { createAgentTools, getToolRegistry } from '../tools'
import { AgentRegistry } from '../agents/AgentRegistry'
import { NODE_COMMAND_TOOLS } from '../tools/NodeManagerTools'
import { NODE_AGENT_TOOL_NAMES, NODE_MUTATION_TOOLS } from '../tools/node/agent'
import {
  nodeToolAccess,
  isNodeDelegateInstruction,
  NODE_REPOSITORY_READ_TOOLS,
} from '../nodeAccess'
import { registeredToolScopes } from '../nodeScope'
import { createHostTools } from '../tools/node/hostReadTools'
import { attachHostRunObservation } from '../tools/node/hostRunControls'
import { createEditSelectionTool } from '../tools/EditSelectionTool'
import { createReplyRevisionTool, REPLY_REVISION_TOOL } from '../tools/ReplyRevisionTool'
import { NODE_ACTION_TOOLS } from '../nodeActionPermissions'
import { pendingMcpToolRefusal } from '../mcp/permissions'
import type { ChatTranscript } from './ChatTranscript'
import type { ChatWakes } from './ChatWakes'

/** Shape returned by tools that say what they changed: the diff, and the file it landed in. */
export interface ToolWriteDetails {
  diff?: { old: string; new: string }
  /** The file the call actually wrote. Absent from a tool that changed nothing. */
  path?: string
}

/** What decides the tools of a chat, and what a call is bound to. */
export interface ToolsetHost {
  getToolMode(toolName: string, toolCallId?: string): ToolMode
  readonly toolModes: WritableComputedRef<Record<string, ToolMode>>
  readonly agent: ComputedRef<AgentDefinition | null>
  readonly effectiveNodeScope: ReturnType<typeof nodeScopeEntries>
  getTools(): AgentTool[]
  /** The chat itself, for what is bound to the whole chat. */
  readonly chat: ChatSession
  /** The notes this chat may touch. */
  readonly scopeResolver: ScopeResolver
  readonly skillCeiling: ReadonlySet<string> | undefined
  githubAgent(): AgentDefinition | null
  readonly kind: SessionKind
  readonly anchor: ShallowRef<CommentAnchor | null>
  readonly results: ResultStore
  readonly toolCeiling?: (tool: AgentTool) => boolean
  needsApproval(toolName: string, args?: Record<string, unknown>, permissionKey?: string): boolean
  readonly overrides: Ref<SessionOverrides>
  readonly permissionMode: WritableComputedRef<PermissionMode>
  /** Moves whenever the conversation is replaced: cleared, reopened. */
  readonly generation: number
  /** Set once the chat is torn down; nothing may be published after it. */
  readonly destroyed: boolean
  /** Advances before a conversation is replaced. */
  readonly conversationVersion: Ref<number>
  readonly delegateHost?: ToolContext['delegate']
  readonly turnPolicy: TurnPolicy
  /** The chat a person opened, above any delegated run. */
  readonly root: ChatSession
  readonly id: string
  readonly fileTriggerOwnerId: string
  readonly readGuard: ReadGuard
  readonly nodeScopeIdentity: string | undefined
  ensureDelegationParentId(): Promise<string>
  readonly wakes: Pick<ChatWakes, 'delegationStopEpoch' | 'fileTriggerChain'>
}

/**
 * The tools a chat offers its model, and the wrapper that binds every call to this chat.
 *
 * It owns which sections are open and the last offer made, so a call to a tool that was not
 * offered can be told how to get it.
 */
export class ChatToolset {
  /**
   * Sections open before this chat's own history: inherited by a delegated run from its parent,
   * or carried over from a chat saved with revealed tool groups. Everything else is derived.
   */
  initialSections: string[] = []
  /** The last section offer, so a call to a closed section's tool can say which one to open. */
  lastOffer: ToolOffer | null = null
  /** Tools this chat answers but does not offer: old names an agent may still call. */
  private hiddenTools: AgentTool[] = []

  constructor(
    private readonly host: ToolsetHost,
    private readonly transcript: ChatTranscript
  ) {}

  hasBackgroundScriptTools(): boolean {
    return (
      this.host.getToolMode('create_script') !== 'off' ||
      Object.entries(this.host.toolModes.value).some(
        ([name, mode]) => name.startsWith('script_') && mode !== 'off'
      )
    )
  }

  /**
   * The sections open on the active branch, in the order they were opened. Derived from the
   * branch's own open calls, so a sibling branch does not share them and a rewind closes them.
   * A chat with node scope has the node section open from the start.
   */
  openToolSections(): string[] {
    const path = this.transcript.activeLeafId
      ? getPathToLeaf(this.transcript.allChatMessages, this.transcript.activeLeafId)
      : this.transcript.allChatMessages
    return mergeOpen(
      alwaysOpenSections(this.host.agent.value),
      this.host.effectiveNodeScope.length ? ['nodes'] : [],
      this.initialSections,
      openSectionsOnPath(path)
    )
  }

  /** A delegated run starts with the sections its parent had open. */
  inheritToolSections(ids: readonly string[]): void {
    this.initialSections = mergeOpen(this.initialSections, ids)
  }

  /** An allowed tool that is answered without being offered, by name. */
  hiddenTool(name: string): AgentTool | undefined {
    this.host.getTools()
    return this.hiddenTools.find((tool) => tool.name === name)
  }

  /** Why a called tool is missing, when it only waits for its section to be opened. */
  missingToolHint(name: string): string | undefined {
    this.host.getTools()
    return this.lastOffer ? closedSectionHint(name, this.lastOffer) : undefined
  }

  getTools(): AgentTool[] {
    const agent = this.host.agent.value
    // Bound to this chat's agent, so `remember` writes where this chat's prompt reads from.
    const nodeScope = this.host.effectiveNodeScope
    const hostOnly =
      nodeScope.some((entry) => entry.kind === 'host') && !registeredToolScopes(nodeScope).length
    const allTools = createAgentTools({
      session: this.host.chat,
      agentId: agent?.id,
      scope: this.host.scopeResolver,
      skillCeiling: this.host.skillCeiling,
      githubAgent: () => this.host.githubAgent(),
      nodeRepositoryApproval:
        this.host.kind === 'run'
          ? undefined
          : async (target, signal) =>
              (await import('@/node/repositoryReadApproval')).repositoryReadApproval()(
                target,
                signal
              ),
      githubApproval:
        this.host.kind === 'run'
          ? undefined
          : async (connection, signal) =>
              (await import('@/github/approveConnection')).connectionApproval()(connection, signal),
    }).filter(
      (tool) =>
        !hostOnly ||
        ![
          ...NODE_AGENT_TOOL_NAMES,
          ...NODE_COMMAND_TOOLS,
          ...NODE_REPOSITORY_READ_TOOLS,
          'node_propose_edit',
        ].includes(tool.name)
    )

    // Overrides win over the agent's own tool modes, so a chat that narrowed its permissions
    // stays narrowed. Falls back to the agent when nothing was overridden here.
    const effective = agent
      ? {
          ...agent,
          toolModes: {
            ...this.host.toolModes.value,
            rename_chat: this.host.getToolMode('rename_chat'),
          },
        }
      : null
    const filtered = effective
      ? AgentRegistry.getInstance().filterTools(effective, allTools)
      : allTools.filter(
          (tool) => CORE_TOOLS.has(tool.name) || this.host.getToolMode(tool.name) !== 'off'
        )

    // Appended after the agent's filter, not through it: `filterTools` drops any non-core
    // tool the agent has no mode for, and this one belongs to the session's kind rather than
    // to the agent. `toolModes` still governs whether it needs approval — and `off` there is
    // an answer too, or a comment agent set to never rewrite the note would be handed the one
    // tool that does.
    const offered =
      this.host.kind === 'comment' &&
      this.host.anchor.value?.quote &&
      // An answer in a chat is what the model said, not a note anyone may rewrite; a book is
      // never written to at all.
      !this.host.anchor.value.message &&
      !this.host.anchor.value.cfi &&
      (this.host.toolModes.value[EDIT_SELECTION_TOOL] ?? 'ask') !== 'off'
    // Node scope is an explicit owner surface, independent of optional feature-tool defaults.
    const sectioned = toolDiscoveryMode(agent) === 'sections'
    const delegationTools = [
      'node_delegations',
      'node_delegate',
      'node_delegation_send',
      'node_delegation_status',
      'node_delegation_cancel',
      ...NODE_COMMAND_TOOLS,
    ]
    const scopeTools = [...NODE_AGENT_TOOL_NAMES, ...delegationTools]
    const permitted = filtered.filter(
      (tool) =>
        nodeToolAccess(tool.name, this.host.effectiveNodeScope) !== false &&
        (!isNodeDelegateInstruction(tool.name) || this.host.getToolMode(tool.name) !== 'off')
    )
    const scopeFiltered = this.host.effectiveNodeScope.length
      ? permitted
      : permitted.filter((tool) => !delegationTools.includes(tool.name))
    const withNode = this.host.effectiveNodeScope.length
      ? [
          ...scopeFiltered,
          ...allTools.filter(
            (tool) =>
              (scopeTools.includes(tool.name) ||
                nodeToolAccess(tool.name, this.host.effectiveNodeScope) === true) &&
              this.host.getToolMode(tool.name) !== 'off' &&
              !scopeFiltered.some((value) => value.name === tool.name)
          ),
        ]
      : scopeFiltered
    const withSelection = offered
      ? [...withNode, createEditSelectionTool(this.host.chat)]
      : withNode
    const manageHttp =
      this.host.getToolMode('fetch') !== 'off' || this.hasBackgroundScriptTools()
        ? allTools.find((tool) => tool.name === 'manage_background_tasks')
        : undefined
    if (manageHttp && !withSelection.some((tool) => tool.name === manageHttp.name))
      withSelection.push(manageHttp)
    if (
      this.host.kind === 'comment' &&
      this.host.anchor.value?.message &&
      this.host.anchor.value.quote
    )
      withSelection.push(createReplyRevisionTool(this.host.chat))

    // A discussion about words in a book reads that book, whatever its agent's own tools: the
    // read-only book tools come with the anchor, as the note comes into a note comment's scope.
    // The scope holds the book, and they answer only for books in scope.
    const withBook = this.bookAnchored()
      ? [
          ...withSelection,
          ...allTools.filter(
            (tool) =>
              BOOK_READ_TOOLS.has(tool.name) &&
              !withSelection.some((translationItem) => translationItem.name === tool.name)
          ),
        ]
      : withSelection

    // Every agent can read on in a result it was sent only the start of. Old node names stay
    // callable for an agent that still uses them, but are never offered (`LEGACY_NODE_TOOLS`).
    const hostTools = createHostTools(this.host.chat)
    if (this.host.kind === 'chat' && !this.host.chat.automaticTurn && agent?.compactAtTokens !== 0)
      hostTools.push(createCompactContextTool(() => this.host.chat.messagesForModel()))
    const everything = answersOnlyScripts(
      [...withBook, ...hostTools, createReadResultTool(this.host.results)].filter(
        (tool) => !this.host.toolCeiling || this.host.toolCeiling(tool)
      )
    )
    this.hiddenTools = this.wrapToolsForSession(
      everything.filter((tool) => LEGACY_NODE_TOOLS.has(tool.name))
    )
    const allowed = everything.filter((tool) => !LEGACY_NODE_TOOLS.has(tool.name))
    if (!sectioned) {
      this.lastOffer = null
      return this.wrapToolsForSession(allowed)
    }
    // Context tools belong to the passage or the conversation, not to a section. The node tools
    // a scope brings wait in the node section, open from the start (`openToolSections`).
    const context = new Set([REPLY_REVISION_TOOL, READ_RESULT, 'rename_chat', COMPACT_CONTEXT])
    for (const tool of hostTools) context.add(tool.name)
    if (manageHttp && (this.openToolSections().includes('web') || this.hasBackgroundScriptTools()))
      context.add(manageHttp.name)
    if (offered) context.add(EDIT_SELECTION_TOOL)
    if (this.bookAnchored()) for (const name of BOOK_READ_TOOLS) context.add(name)
    const offer = offerSections({
      allowed,
      metadata: getToolRegistry(allTools),
      context,
      open: this.openToolSections(),
      asks: (tool) => this.host.needsApproval(tool.name, undefined, tool.permissionKey),
      live: (id) =>
        id === 'nodes'
          ? nodeSectionLive(
              this.host.effectiveNodeScope,
              this.host.overrides.value.nodeTarget,
              this.host.permissionMode.value
            )
          : undefined,
      // The agent's own words for a section win over the vault-wide ones.
      overrides: {
        ...AbeleConfig.getInstance().ai.prompts?.toolDescriptions,
        ...agentSectionOverrides(agent),
      },
    })
    this.lastOffer = offer
    return this.wrapToolsForSession(emulatedTools(offer))
  }

  /** Whether this is a discussion about words in a book: its anchor names a place in one. */
  bookAnchored(): boolean {
    return !!this.host.anchor.value?.cfi && !this.host.anchor.value.message
  }

  /**
   * Bind each call to this chat explicitly, including across awaits and concurrent calls.
   */
  wrapToolsForSession(tools: AgentTool[]): AgentTool[] {
    return tools.map((tool) => ({
      ...tool,
      execute: async (
        id: string,
        params: Record<string, unknown>,
        signal?: AbortSignal,
        callerCtx?: ToolContext
      ): Promise<AgentToolResult> => {
        const generation = this.host.generation
        const turn = this.transcript.currentTurnId()
        const stopEpoch = this.host.wakes.delegationStopEpoch
        const isCurrent = () =>
          !signal?.aborted &&
          !this.host.destroyed &&
          stopEpoch === this.host.wakes.delegationStopEpoch &&
          generation === this.host.generation &&
          turn === this.transcript.currentTurnId()
        const assertCurrent = () => {
          if (!isCurrent()) throw new DOMException('Stopped', 'AbortError')
        }
        if (this.host.toolCeiling && !isSectionOpener(tool) && !this.host.toolCeiling(tool))
          throw new Error('This tool is outside the hosted run permission ceiling')
        // ZIP's selected array and invocation owner must not change during approval/tracker awaits.
        const invocationParams =
          tool.name === 'zip'
            ? { ...snapshotZipRequest(params) }
            : tool.name === 'node_propose_edit' || NODE_MUTATION_TOOLS.includes(tool.name)
              ? structuredClone(params)
              : params
        if (NODE_ACTION_TOOLS.includes(tool.name) && this.host.getToolMode(tool.name) === 'off')
          throw new Error(
            isNodeDelegateInstruction(tool.name) && this.host.getToolMode('delegate') === 'off'
              ? 'Node delegation is off: Delegate tool permission is off'
              : 'Node tool is off: folder needs edit and run access'
          )
        const ownerAgent = this.host.agent.value
        const version = this.host.conversationVersion.value
        const invocationApp = GlobalStore.getInstance().app
        let commandStartedAt: number | undefined
        const ctx: ToolContext = {
          onNodeCommandProgress: (output, stop) => {
            if (!isCurrent()) return
            const row = this.transcript.allMessages.value.findLast(
              (message) => message.role === 'tool-call' && message.toolCallId === id
            )
            if (!row) return
            if (stop) commandStartedAt ??= Date.now()
            attachHostRunObservation(row, {
              output,
              startedAt: commandStartedAt,
              ...(stop && commandStartedAt !== undefined
                ? { control: { startedAt: commandStartedAt, stop } }
                : { finishedAt: Date.now() }),
            })
          },
          delegate: this.host.delegateHost,
          scope: this.host.scopeResolver,
          session: this.host.chat,
          onNodeFileTarget: (target) => {
            if (!isCurrent()) return
            this.transcript.updateChatMessage(
              (m) => m.role === 'tool-call' && m.toolCallId === id,
              (m) => ({ ...m, toolNodeTarget: structuredClone(target) })
            )
          },
          agentId: tool.name === 'zip' ? ownerAgent?.id : this.host.agent.value?.id,
          app: invocationApp,
          validateWrite: () => {
            // Ownership/permission validation is distinct from cancellation. ZIP checks
            // cancellation before issuance, but a confirmed native save still has an
            // honest result and may grant its output to the unchanged invocation owner.
            if (
              this.host.destroyed ||
              this.host.conversationVersion.value !== version ||
              turn !== this.transcript.currentTurnId() ||
              !ownerAgent ||
              this.host.agent.value !== ownerAgent ||
              GlobalStore.getInstance().app !== invocationApp
            )
              throw new UiError(uiMessage('streamBError.e4184853d0'))
            if (
              !(ctx.interactive && ctx.approved) &&
              this.host.needsApproval('zip', invocationParams)
            )
              throw new UiError(uiMessage('streamBError.960fe81dfd'))
          },
          skillCeiling: this.host.skillCeiling,
          interactive: this.host.kind !== 'run',
          listenerRevision: callerCtx?.listenerRevision,
          listenerPath: callerCtx?.listenerPath,
          downloadKeyConsent: callerCtx?.downloadKeyConsent,
          approved:
            callerCtx?.approved === true ||
            (tool.name !== 'node_propose_edit' &&
              (await this.host.turnPolicy.isApproved(id, tool.permissionKey, tool.destinationKey))),
        }
        assertCurrent()
        // Delegated branches write to their root chat, with the branch's own run identity.
        const recording = this.host.root.rewind.track(
          tool.name,
          `${this.host.id}:${turn ?? id}`,
          undefined,
          isCurrent
        )
        const chatFile = this.host.root.currentChatFile.value?.path
        ctx.app = chatFile
          ? attributeTriggerWrites(
              recording.app,
              this.host.fileTriggerOwnerId,
              this.host.wakes.fileTriggerChain
            )
          : recording.app
        try {
          // Before anything is written, so a refused call changes nothing at all.
          const refused = await this.host.readGuard.check(tool.name, params, ctx)
          if (refused) throw new Error(refused)
          assertCurrent()
          const identityRefusal = pendingMcpToolRefusal(
            tool,
            AbeleConfig.getInstance().ai.mcpServers
          )
          if (identityRefusal) throw new Error(identityRefusal)
          if (NODE_MUTATION_TOOLS.includes(tool.name) && !this.host.nodeScopeIdentity) {
            await this.host.ensureDelegationParentId()
            assertCurrent()
            if (this.host.destroyed || this.host.conversationVersion.value !== version)
              throw new UiError(uiMessage('streamBError.e4184853d0'))
          }
          const result = await tool.execute(id, invocationParams, signal, ctx)
          // Cancellation stops the caller waiting; it cannot recall a native save. Return
          // its real outcome to direct callers, while fencing all session bookkeeping.
          if (!isCurrent()) return result
          await this.host.readGuard.record(tool.name, params, result, isCurrent)
          if (!isCurrent()) return result
          // After the guard, which has to see a file's text as the tool gave it.
          this.host.results.keep(tool.name, id, result)
          // The one place that sees a tool's name, its arguments and its result together, so
          // the one place a successful write becomes a link. A run's writes belong to its
          // root chat, which has the durable file and footer card.
          // A call that failed threw, and never reaches this line — which is the whole check
          // that a write that did not happen links nothing.
          const linkOwner = this.host.kind === 'run' ? this.host.root : this.host.chat
          if (linkOwner.kind !== 'run' && TOUCHING_TOOLS.includes(tool.name)) {
            // The tool says what it wrote, and only when it wrote something. Falling back to
            // the `path` argument instead would link a call that came to nothing — a `replace`
            // whose actions all matched nothing asks about a file it then leaves alone.
            const details = result.details as ToolWriteDetails | undefined
            linkOwner.noteTouched(details?.path ?? '')
          }
          return result
        } finally {
          await recording.close()
        }
      },
    }))
  }
}
