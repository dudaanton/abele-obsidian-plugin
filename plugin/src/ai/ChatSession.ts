import { markHealthAction } from '@/diagnostics/healthActivity'
import { mergeQueueWithdrawals } from './queueWithdrawals'
import { pauseBackgroundWakes } from '@/automations/VaultBackgroundCommands'
import type { WakeBatch } from '@/automations/BackgroundTasks'
import type { FileChange, FileWake, FileWakeBatch } from '@/automations/FileTriggers'
import { identifyFileTriggerChat } from '@/automations/VaultFileTriggers'
import { chatPromptCacheKey } from './client/promptCache'
import type { ReasoningEffort } from './chatEffort'
import { ANSWER_FORM_TOOL, answerFormMode } from './scriptAnswers'
import { chatFormOwner, waitingForms, type FormAbandoned } from '@/scripting/WaitingForms'
import {
  NODE_ACTION_TOOLS,
  localNodeActionModes,
  saveLocalNodeActionModes,
  nodeActionModes,
} from './nodeActionPermissions'
import { type UiMessage, UiError, presentUiError, uiMessage } from '@/i18n/streamBErrors'
import { t } from '@/i18n'
import type { ChatLetter, LetterChat } from '@/chats/chatLetters'
import {
  computed,
  effectScope,
  ref,
  shallowRef,
  toRaw,
  watch,
  type EffectScope,
  type ShallowRef,
  type Ref,
} from 'vue'
import { TFile, Notice } from 'obsidian'
import { settledAttention, type LocalAttention } from '@/agents/attention'
import type { OpenChatPages } from './chatPages'
import { AgentsService } from '@/agents/AgentsService'
import { nanoid } from 'nanoid'
import dayjs from 'dayjs'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import type {
  AgentEvent,
  AgentTool,
  Message,
  ModelConfig,
  ToolCallContent,
  ToolDefinition,
} from './client'
import { projectBranchCuts } from './chatBranchCuts'
import { ChatStorage } from './ChatStorage'
import { cloneChatPath } from './chatClone'
import { ownsDelegationIdentity } from './delegationIdentity'
import { NODE_AGENT_TOOL_NAMES } from './tools/node/agent'
import { reconcileNodeScopeApproval } from './tools/node/owner'
import { nodeRepositoryToolsHost } from './tools/node'
import { combineNodeScopeEntries, hasNodeScope, nodeScopeEntries } from './nodeScope'
import {
  defaultChatToolMode,
  intersectNodeScope,
  intersectToolModes,
  restrictChatAccess,
  sameSetting,
} from './session/joinChatSettings'
import { isNodeDelegateInstruction, nodeToolAccess, migrateNodeAccess } from './nodeAccess'
import { NodeService } from '@/node/NodeService'
import type { ChatBindingRecovery } from './chatAnchorStore'
import type {
  AnchorStoragePort,
  ChatAnchor,
  ChatRevision,
  ChatSelectionSnapshot,
  RevisionPorts,
  RevisionReference,
} from '@/selection/types'
import type { BindingState, BindingStateChange } from './chatBindingWrite'
import { isBindingAnnotation } from './chatBindingHistory'
import { ChatLogWriter, type ChatSnapshot, type ParsedChat } from './ChatLog'
import { sectionsOfLegacyGroups } from './toolSections'
import { deferChat } from './chatCopy'
import type { PathRename } from './noteRenames'
import { isReplyCorrection } from './replyAnnotations'
import type { HighlightColor } from '@/reader/highlights'
import { CommentService } from './CommentService'
import { ChatSummarizer, type SummarizerHost } from './ChatSummarizer'
import { ChatInterceptor, type InterceptorHost } from './ChatInterceptor'
import { toolPermissionKey, migrateMcpModes, unresolvedMcpPermissionKey } from './mcp/permissions'
import { notifyMcpPermissionReset } from './mcp/settings'
import { AgentRegistry } from './agents/AgentRegistry'
import {
  normaliseChecks,
  normaliseContextDepth,
  type AgentDefinition,
  type OverrideKey,
  type ScopeEntry,
  type SessionOverrides,
  type InterceptorEntry,
} from './agents/types'
import {
  ChatMessage,
  ChatMetadata,
  type TouchedNote,
  migrateOldPermissions,
  type CommentAnchor,
  type ChatDraft,
  type MessageComment,
  type ToolMode,
  type PermissionMode,
  type AiSettings,
  type SubAgentRunRef,
  type QueuedMessage,
  type DelegationWakeFence,
  type ChatReplyTo,
} from './types'
import type { CommentState } from '@/editor/CommentPlugin'
import { isScriptPath } from '@/scripting/scriptPath'
import { composerSkills, loadSkillContent, offeredSkills } from './tools/SkillTool'
import type { ToolContext } from './toolContext'
import { ScopeResolver } from './ScopeResolver'
import { renamedScope, trackOpenScope } from './scopeEntries'
import { markScope, settleScope, type ScopeMarks } from './accessRenames'
import { tokenOffloadsOf } from '@/sync/tokenOffloadCoordinator'
import { pathCoordinatorOf } from '@/sync/pathCoordinator'
import { ReadGuard } from './readGuard'
import { ChatRewind } from './rewind/ChatRewind'
import { ResultStore } from './resultStore'
import { TurnPolicy } from './interceptor/turnPolicy'
import type { ToolPolicy } from './interceptor/policy'
import { retryHeld, sendHeld } from './interceptor/scriptSend'
import {
  copyEntries,
  entriesOf,
  legacyFields,
  normaliseEntries,
  SINGLE_ENTRY_ID,
  withLegacyPatch,
} from './interceptor/entries'
import {
  getPathToLeaf,
  findDeepestLeaf,
  findDefaultLeaf,
  reattachOrphans,
  getInternalMessagesForPath,
  backfillParentIds,
  backfillChatMessageIds,
} from './chatTree'
import type { ChatService } from './ChatService'
import { type TranscriptHost, ChatTranscript, linkToBubbles } from './session/ChatTranscript'
import { type PersistenceHost, ChatPersistence } from './session/ChatPersistence'
import { type AttentionStateHost, ChatAttentionState } from './session/ChatAttentionState'
import { type ReplyEditsHost, ChatReplyEdits } from './session/ChatReplyEdits'
import { type ToolsetHost, ChatToolset } from './session/ChatToolset'
import {
  type WakesHost,
  ChatWakes,
  LISTENER_AUTHORITY,
  deliverBackgroundWake,
} from './session/ChatWakes'
import { type ApprovalsHost, ChatApprovals, type ApprovedCall } from './session/ChatApprovals'
import { type TurnHost, ChatTurn } from './session/ChatTurn'
import { type SendingHost, ChatSending } from './session/ChatSending'
import { type PolicyDecision } from './interceptor/policy'

export type SessionKind = 'chat' | 'run' | 'comment'

export interface SessionParent {
  /** The session that delegated. */
  sessionId: string
  /** The tool call that started this run, so the branch renders under it. */
  toolCallId: string
}

export interface SessionOptions {
  delegateHost?: ToolContext['delegate']
  toolCeiling?: (tool: AgentTool) => boolean
  kind?: SessionKind
  agentId?: string
  depth?: number
  root?: ChatSession
  fileTriggerChain?: string[]
  parent?: SessionParent
  /** Called instead of writing a chat file, for a run whose coordinator owns persistence. */
  onPersist?: () => void
  /** Where a comment sits. Seeds the note into scope and travels in the file's meta record. */
  anchor?: CommentAnchor
}

export class ChatSession
  implements
    SummarizerHost,
    InterceptorHost,
    AnchorStoragePort,
    TranscriptHost,
    PersistenceHost,
    AttentionStateHost,
    ReplyEditsHost,
    ToolsetHost,
    WakesHost,
    ApprovalsHost,
    TurnHost,
    SendingHost
{
  readonly createdAt = Date.now()
  readonly delegateHost?: ToolContext['delegate']
  readonly toolCeiling?: (tool: AgentTool) => boolean
  private static readonly TITLE_GENERATION_TRIGGERS = [1]
  /**
   * The turns after which the history summary is written again.
   *
   * Early, so a new chat's card says something at once; then twice more as the conversation
   * becomes what it is about. Never per turn: each one is a background request, and a chat
   * that is still going on is the one somebody needs a summary of least.
   */
  private static readonly SUMMARY_TRIGGERS = [1, 4, 12]

  public readonly id: string

  /** The message tree, the model history behind it, and the archive pages still on disk. */
  readonly transcript: ChatTranscript = new ChatTranscript(this)
  readonly archivedMessageCount: Ref<number> = this.transcript.archivedMessageCount
  readonly messages: Ref<ChatMessage[]> = this.transcript.messages
  readonly allMessages: Ref<ChatMessage[]> = this.transcript.allMessages

  /** The one writer of this chat's file. */
  readonly persistence: ChatPersistence = new ChatPersistence(this, this.transcript)
  readonly chatTitle: Ref<string> = this.persistence.chatTitle
  readonly manualTitle: Ref<boolean> = this.persistence.manualTitle
  /** Why the conversation is not saved, for as long as it is not, and where its copy went. */
  readonly unsaved: ShallowRef<{ reason: string; copy?: string } | null> = this.persistence.unsaved

  /** What waits for the person: approvals, questions, failures and interrupted work. */
  readonly attentionState: ChatAttentionState = new ChatAttentionState(this, this.transcript)
  readonly attention: ShallowRef<LocalAttention> = this.attentionState.attention
  readonly pendingQuestions: Ref<{
    questions: { question: string; options: string[] }[]
    currentIndex: number
    answers: string[]
    resolve: (answers: string[] | null) => void
  } | null> = this.attentionState.pendingQuestions

  /** Checked rewrites of messages already in the file. */
  readonly replyEdits: ChatReplyEdits = new ChatReplyEdits(this, this.transcript)
  readonly bindingRecoveries: ShallowRef<ChatBindingRecovery[]> = this.replyEdits.bindingRecoveries

  /** Which tools this chat offers, and each call bound to it. */
  readonly toolset: ChatToolset = new ChatToolset(this, this.transcript)

  /** Turns nobody typed: background results, file triggers, listeners, letters. */
  readonly wakes: ChatWakes = new ChatWakes(this, this.transcript)
  readonly backgroundWakeChecks: WeakMap<DelegationWakeFence, () => boolean> =
    this.wakes.backgroundWakeChecks

  /** Tool calls waiting for a decision, and running the ones that got it. */
  readonly approvals: ChatApprovals = new ChatApprovals(this, this.transcript)
  readonly turnPolicy: TurnPolicy = this.approvals.turnPolicy
  readonly listenerReview: ShallowRef<{
    call: string
    path: string
    revision?: string
    changed: boolean
  }> = this.approvals.listenerReview
  readonly pendingToolCalls: Ref<ToolCallContent[]> = this.approvals.pendingToolCalls
  readonly isExecutingTool: Ref<boolean> = this.approvals.isExecutingTool
  /** The call at the head of the queue that was allowed or refused and could not go on. */
  readonly approvalFailure: ShallowRef<{ call: string; reason: string } | null> =
    this.approvals.approvalFailure

  /** The agent loop: streaming, automatic retry and Stop. */
  readonly turn: ChatTurn = new ChatTurn(this, this.transcript)
  readonly retrying: Ref<{ attempt: number; of: number; secondsLeft: number } | null> =
    this.turn.retrying
  readonly isStreaming: Ref<boolean> = this.turn.isStreaming
  readonly reconnecting: Ref<'waiting' | 'connecting' | null> = this.turn.reconnecting
  readonly streamingContent: Ref<string> = this.turn.streamingContent
  readonly streamingThinking: Ref<string> = this.turn.streamingThinking

  /** A message on its way into a turn, and what follows the turn. */
  readonly sending: ChatSending = new ChatSending(this, this.transcript)
  readonly answerCheck: Ref<{ id: string; by: string; at?: number; of?: number } | null> =
    this.sending.answerCheck
  readonly queuedMessages: Ref<QueuedMessage[]> = this.sending.queuedMessages

  get phoneHistoryPaged() {
    return !!this.displayPages?.phone
  }
  get historyIsPaged(): boolean {
    return this.displayPages !== null
  }

  async prepareDraftEdit() {
    if (this.displayPages?.phone) await this.ensureModelHistory()
  }
  private branchSelectionRevision = 0
  private chatCreated = ''
  get fileTriggerOwnerId(): string {
    const owner = this.root
    const id = (owner.chatIdentity ??= crypto.randomUUID())
    const chat = owner.currentChatFile.value?.path
    if (chat) identifyFileTriggerChat(chat, id)
    return id
  }

  fileTriggerCauses(): string[] {
    return [...new Set([...this.wakes.fileTriggerChain, this.fileTriggerOwnerId])]
  }

  private readonly chatIdentityRef = ref<string>()
  get chatIdentity(): string | undefined {
    return this.chatIdentityRef.value
  }
  set chatIdentity(value: string | undefined) {
    this.chatIdentityRef.value = value
  }
  /** Existing durable chat identity, not the transient tab/AgentLoop ID. */
  get delegationParentId(): string | undefined {
    const file = this.currentChatFile.value
    return file && this.chatIdentity && ownsDelegationIdentity(this.chatIdentity, file.path)
      ? this.chatIdentity
      : undefined
  }
  /** Durable owner for device-local script review presentation. */
  get scriptReviewChatId(): string | undefined {
    return this.delegationParentId ?? this.currentChatFile.value?.path
  }
  private backgroundAbort: AbortController | null = null
  private runPostTurn: Promise<void> | null = null
  /** Changes before replacing a conversation; saving its first file does not change it. */
  public readonly conversationVersion = ref(0)
  /** The reserved clone tab is read-only until its independent snapshot has been adopted. */
  public readonly preparingClone = ref(false)
  /** The live conversation owns this draft, including imports, independently of every view. */
  public readonly draft = ref<ChatDraft>({ text: '', attachments: [] })
  get generation(): number {
    return this.conversationVersion.value
  }
  /** Refuses a write to a file this conversation has not seen as it is now. See `readGuard.ts`. */
  readonly readGuard = new ReadGuard({
    history: () => this.getMessagesForModel(),
    scope: () => this.scopeResolver,
  })
  /** Keeps a result too big to send whole, for `read_result`. See `resultStore.ts`. */
  readonly results = new ResultStore({
    messages: () => {
      const path = this.activeLeafId
        ? getPathToLeaf(this.allChatMessages, this.activeLeafId)
        : this.allChatMessages
      // Keep the existing conversation-wide store on ordinary paths; explicit cuts narrow it.
      return this.transcript.pendingBranchCut || path.some((message) => message.branchCutAfter)
        ? this.transcript.getBranchInternalMessages()
        : this.allInternalMessages
    },
  })
  /**
   * What this chat's agent changed in the vault, turn by turn, and the way back. See
   * `rewind/ChatRewind.ts`. Built on first use: a session made before the app is known — a
   * test's — has no vault to watch.
   */
  private rewindLog: ChatRewind | null = null
  /** Local publications/settings and writes, including edits that never call markDirty. */
  localRevision = 0
  get nodeCardIndices(): readonly number[] | undefined {
    const index = this.transcript.navigationIndex.value
    return index?.path === toRaw(this.messages.value) ? index.cards : undefined
  }
  get helperMessages(): ChatMessage[] {
    const all = this.allMessages.value,
      index = this.transcript.navigationIndex.value
    return index?.all === toRaw(all) ? index.helpers.map((position) => all[position]) : all
  }
  public readonly isGeneratingTitle = ref(false)
  public readonly isCompacting = ref(false)
  public readonly currentChatFile = shallowRef<TFile | null>(null)
  public readonly error = ref<string | null>(null)
  public readonly errorPresentation = shallowRef<UiMessage | null>(null)

  get attentionBusy(): boolean {
    return this.isBusy
  }

  // UI preferences
  public readonly hideReasoning = ref(false)

  /** Which agent this chat runs on. Everything not overridden is resolved from it on each read. */
  public readonly agentId = ref('')
  /** Only what somebody deliberately changed in this chat. Empty means "follow the agent". */
  public readonly overrides = ref<SessionOverrides>({})
  get nodeScopeIdentity(): string | undefined {
    return this.delegationParentId
  }

  noteNodeWorktreeSwitch(label: string): void {
    this.appendChatMessage({
      id: nanoid(),
      role: 'system',
      content: `Node worktree: ${label}`,
      timestamp: Date.now(),
    })
    this.updateVisibleMessages()
    this.markDirty()
  }

  /** The agent in force, falling back to the default one if this chat's agent was deleted. */
  public readonly agent = computed<AgentDefinition | null>(() => {
    const registry = AgentRegistry.getInstance()
    return registry.get(this.agentId.value) ?? registry.defaultAgent()
  })

  /**
   * Whether something is running that a message typed now would land in the middle of.
   *
   * Streaming is only one of them. A tool approved by hand runs outside the loop, and a failed
   * request counting down to its next attempt has no loop at all — in both the conversation
   * is half-way through a turn, so a message has to wait for it rather than start another.
   */
  get isBusy(): boolean {
    return (
      this.preparingClone.value ||
      this.replyEdits.replyChanging ||
      this.turn.startingTurns.value > 0 ||
      this.isStreaming.value ||
      this.isCompacting.value ||
      this.isExecutingTool.value ||
      this.retrying.value !== null ||
      // A script deciding about a message: what is sent meanwhile waits for its decision.
      this.interceptor.working.value ||
      // The interceptor reading the finished answer: the next message waits for what stays.
      this.answerCheck.value !== null
    )
  }

  /** Automatic tab eviction must leave every unfinished turn with its presenter. */
  get canCloseIdleTab(): boolean {
    const draft = this.draft.value
    return (
      !this.isBusy &&
      !this.isMidTurn &&
      !this.moving.value &&
      !draft.text.length &&
      !draft.attachments.length &&
      !draft.editingDraftId &&
      !draft.imports?.pending.size
    )
  }

  /**
   * True while the conversation must not be touched from outside.
   *
   * A `tool_use` and its `tool_result` are one pair as far as every provider is concerned, so
   * anything inserted between them is a history the next request is rejected for — and the
   * agent binding, the scope and the kind are all read by a turn already in flight. A turn
   * being prepared or running, a turn paused on an approval, a turn waiting on an answer and a
   * compaction rewriting the history are the states that means, and everything that would edit the
   * conversation under one of them asks here first.
   */
  get isMidTurn(): boolean {
    // A message whose files are still being read goes out with the agent and scope it was sent to.
    if (this.preparingClone.value || this.turn.startingTurns.value > 0) return true
    if (this.replyEdits.replyChanging || this.isStreaming.value || this.isCompacting.value)
      return true
    if (this.interceptor.working.value || this.answerCheck.value) return true
    return this.pendingToolCalls.value.length > 0 || this.pendingQuestions.value !== null
  }

  /**
   * True while `CommentService` is carrying this conversation between the margin and a tab.
   *
   * A move rewrites what the file says this is, waits on the write, and only then moves the
   * maps that answer for the id — so a second press landing inside that gap works from a
   * conversation half of which has already moved: two history entries, or a session dropped
   * from `sessions` and never filed in `expanded`. Reactive, because both the card and the
   * sidebar draw their button from it while the move is in flight.
   */
  public readonly moving = ref(false)

  /**
   * Records that this chat wrote to `path`.
   *
   * Called by the tool wrapper on every successful write, and public so a live check can drive
   * a link without a model behind it. Only notes and scripts are kept: a footer exists under a
   * note and the code view lists a script's chats the same way, so a chat that wrote a
   * `.canvas` or another chat file has nothing to appear under.
   */
  noteTouched(path: string): void {
    const clean = path.trim().replace(/^\.?\//, '')
    if (
      !clean.endsWith('.md') &&
      !isScriptPath(clean) &&
      !clean.split('/').some((part) => part.startsWith('.'))
    )
      return
    if (clean === this.currentChatFile.value?.path) return

    this.wroteThisTurn = true
    const at = new Date().toISOString()
    const existing = this.touched.value.find((note) => note.path === clean)
    this.setTouchedNotes(
      existing
        ? this.touched.value.map((note) => (note.path === clean ? { path: clean, at } : note))
        : [...this.touched.value, { path: clean, at }]
    )
    // A note can already be open while its creator is still running. Publish the link
    // without waiting for the coalesced log write; that write persists the same record.
    this.mirrorNoteLinks()
    this.markDirty()
  }

  /** Committed file-owned identity; never inferred from a session's basename. */
  commentIdentity?: string
  bindCommentIdentity(id: string, renamedLocation?: string): void {
    this.commentIdentity = id
    if (renamedLocation) this.log.relocateDiscussion(id, renamedLocation)
  }
  get commentId(): string | null {
    return this.commentIdentity ?? null
  }

  /**
   * What the marker's icon shows. Pending comes first: a turn waiting on approval is still
   * streaming as far as the loop is concerned, and "answer me" is the more useful thing to say.
   */
  public readonly commentState = computed<CommentState>(() => {
    if (this.pendingToolCalls.value.length || this.pendingQuestions.value) return 'pending'
    if (this.isStreaming.value || this.isExecutingTool.value) return 'busy'
    if (this.error.value) return 'error'
    return 'idle'
  })

  // Per-chat model selection. Writable: assigning records an override, which is what every
  // existing caller (the model picker, ChatService.switchModel) already means by assigning.
  public readonly activeProviderId = computed<string>({
    get: () => this.overrides.value.providerId ?? this.agent.value?.providerId ?? '',
    set: (value) => this.setOverride('providerId', value),
  })
  public readonly activeModelId = computed<string>({
    get: () => this.overrides.value.modelId ?? this.agent.value?.modelId ?? '',
    set: (value) => this.setOverride('modelId', value),
  })

  /**
   * How hard the model thinks in this chat: the chat's own level, else its model's. A chat's own
   * level outlives a switch to a model that does not reason, and applies again on the way back.
   */
  public readonly reasoningEffort = computed<ReasoningEffort | undefined>({
    get: () => this.overrides.value.reasoningEffort ?? this.resolveModel()?.reasoningEffort,
    set: (value) =>
      value ? this.setOverride('reasoningEffort', value) : this.clearOverride('reasoningEffort'),
  })

  // Per-chat tool permissions
  public readonly permissionMode = computed<PermissionMode>({
    get: () =>
      this.overrides.value.permissionMode ?? this.agent.value?.permissionMode ?? 'confirm-all',
    set: (value) => this.setOverride('permissionMode', value),
  })
  private readonly pendingNodeActionAgents = new Set<string>()
  bindLocalNodeActionModes(identity: string): void {
    for (const agent of this.pendingNodeActionAgents) {
      saveLocalNodeActionModes(identity, agent, localNodeActionModes(this.id, agent))
      saveLocalNodeActionModes(this.id, agent, {})
    }
    this.pendingNodeActionAgents.clear()
  }
  public readonly toolModes = computed<Record<string, ToolMode>>({
    get: () => this.folderToolAccess.value.modes,
    set: (value) => {
      if (!this.nodeScopeIdentity) this.pendingNodeActionAgents.add(this.agentId.value)
      saveLocalNodeActionModes(this.nodeScopeIdentity ?? this.id, this.agentId.value, value)
      const persisted = { ...value }
      for (const name of NODE_ACTION_TOOLS) delete persisted[name]
      this.setOverride('toolModes', persisted)
    },
  })

  private readonly accessFolder = shallowRef<{ id: string | null | undefined } | null>(null)

  /** Opening or explicitly moving a chat selects the folder whose grants this session uses. */
  setAccessFolder(id: string | null | undefined): void {
    this.accessFolder.value = { id }
  }

  pinAccessFolderOnFirstSave(id: string | null | undefined): void {
    if (this.accessFolder.value) return
    this.setAccessFolder(
      id ?? this.chatService.folders.membershipOf(this.chatService.folderLocation(this))
    )
  }

  private get accessFolderPath(): string {
    const folders = this.chatService.folders
    const saved = this.accessFolder.value
    return saved
      ? folders.pathForMembership(saved.id)
      : folders.folderOf(this.chatService.folderLocation(this))
  }

  private get presentAccessFolderPath(): string {
    return this.chatService.folders.folderOf(this.chatService.folderLocation(this))
  }

  private commonFolderAccess(base: Record<string, ToolMode>) {
    const folders = this.chatService.folders
    const pinned = this.accessFolderPath
    const present = this.presentAccessFolderPath
    const access = folders.accessForFolder(pinned, base)
    if (pinned !== present) {
      access.modes = intersectToolModes(access.modes, folders.accessForFolder(present, base).modes)
      for (const key of Object.keys(access.raisedBy))
        if (access.modes[key] === undefined || access.modes[key] === base[key])
          delete access.raisedBy[key]
    }
    return access
  }

  public readonly folderToolAccess = computed(() => {
    const access = this.commonFolderAccess(this.ownToolModes.value)
    access.modes = nodeActionModes(
      access.modes,
      localNodeActionModes(this.nodeScopeIdentity ?? this.id, this.agentId.value),
      this.agent.value?.toolModes ?? {}
    )
    for (const name of NODE_ACTION_TOOLS) delete access.raisedBy[name]
    return access
  })
  public readonly ownToolModes = computed(() =>
    nodeActionModes(
      this.overrides.value.toolModes ?? this.agent.value?.toolModes ?? {},
      localNodeActionModes(this.nodeScopeIdentity ?? this.id, this.agentId.value),
      this.agent.value?.toolModes ?? {}
    )
  )
  get inheritedNodeScopes() {
    // Scope inspection must not initialize the vault-wide folder index. Its
    // existing owner loads it, and consumers react when that catalog arrives.
    const folders = this.chatService.initializedFolders
    if (!folders) return []
    const pinned = this.accessFolderPath
    const present = this.presentAccessFolderPath
    const sources = folders.nodeScopesForFolder(pinned)
    if (pinned === present) return sources
    const grants = combineNodeScopeEntries(
      folders.nodeScopesForFolder(present).flatMap(({ entries }) => entries)
    )
    return sources.flatMap((source) => {
      const entries = intersectNodeScope(source.entries, grants)
      return entries.length ? [{ ...source, entries }] : []
    })
  }
  get effectiveNodeScope() {
    return nodeScopeEntries(this)
  }
  waitForFolderAccess(): Promise<void> | undefined {
    if (this.accessFolder.value?.id) return this.chatService.folders.waitForInitialLoad()
    const folders = this.chatService.initializedFolders
    if (!folders) return
    if (folders.membershipOf(this.chatService.folderLocation(this)))
      return folders.waitForInitialLoad()
  }
  public readonly folderToolFloor = computed(() => {
    const modes = this.commonFolderAccess({}).modes
    for (const name of NODE_ACTION_TOOLS) delete modes[name]
    return Object.keys(modes).length ? modes : undefined
  })
  public readonly customSystemPrompt = ref('')
  public readonly customSystemPromptNotePath = ref('')

  /** Draft review before a message reaches the main agent. */
  public readonly interceptor: ChatInterceptor

  // Per-session scope
  public readonly scopeResolver: ScopeResolver
  private readonly untrackScope: () => void
  /** The marks the file had for the access it was loaded with; gone once that access changes. */
  private scopeMarks: ScopeMarks | undefined
  /** Entries withheld because their rename history could not be settled. */
  public readonly unsureScope = ref<ScopeEntry[]>([])
  /** Its access exactly as the file had it when it was loaded. */
  private savedScope: ScopeEntry[] | undefined

  /** Title generation and compaction. Kept behind SummarizerHost, not reached into directly. */
  readonly summarizer: ChatSummarizer

  /** Set while the resolver is being rewritten from the agent, so the watcher stays quiet. */
  private syncingScope = false
  private readonly effects: EffectScope

  /**
   * A chat a person talks to, a run some agent was handed by another, or a comment anchored
   * in a note. Not readonly: expanding a comment turns it into a chat in place, and returning
   * it turns it back.
   *
   * Reactive behind an accessor rather than a bare field, so that every `session.kind` already
   * written stays what it was while the views that switch on it follow the change. The card in
   * the margin is the one that must: it reads this to choose between a live thread and the
   * read-only summary of a conversation that has moved to the sidebar, and a plain field left
   * it showing whichever of the two it was mounted with.
   */
  private readonly kindRef: ShallowRef<SessionKind>

  get kind(): SessionKind {
    return this.kindRef.value
  }

  set kind(value: SessionKind) {
    if (this.anchor.value)
      this.persistence.metadataIntent.noteSetting(
        'kind',
        this.kind === 'comment' ? 'comment' : 'chat',
        value === 'comment' ? 'comment' : 'chat'
      )
    this.kindRef.value = value
  }
  /** Where this session is anchored, for a comment and for a chat expanded from one. */
  public readonly anchor = shallowRef<CommentAnchor | null>(null)

  setAnchor(anchor: CommentAnchor | null): void {
    const intent = this.persistence.metadataIntent
    intent.noteSetting('anchor', this.anchor.value ?? undefined, anchor ?? undefined)
    const kind = this.kind === 'comment' ? 'comment' : 'chat'
    intent.noteSetting('kind', this.anchor.value ? kind : undefined, anchor ? kind : undefined)
    this.anchor.value = anchor
  }

  setPromptField(field: 'customSystemPrompt' | 'customSystemPromptNotePath', value: string): void {
    this.persistence.metadataIntent.noteSetting(
      field,
      this[field].value || undefined,
      value || undefined
    )
    this[field].value = value
  }

  /**
   * The notes this chat wrote to, oldest first write first.
   *
   * Replaced, never pushed into: a `shallowRef` does not see a push, and every view of this
   * list is downstream of the ref.
   */
  public readonly touched = shallowRef<TouchedNote[]>([])

  setTouchedNotes(notes: TouchedNote[]): void {
    this.persistence.metadataIntent.noteSetting(
      'touched',
      this.touched.value.length ? this.touched.value : undefined,
      notes.length ? notes : undefined
    )
    this.touched.value = notes
  }

  /**
   * Comments asked about passages of this chat's answers, kept in its metadata because an
   * answer has no text of ours to carry a marker in. Replaced, never pushed into.
   */
  public readonly messageComments = shallowRef<MessageComment[]>([])

  /** Files a comment on one of this chat's answers and writes the chat, so the file has it. */
  async addMessageComment(comment: MessageComment): Promise<void> {
    const next = [...this.messageComments.value, comment]
    this.persistence.metadataIntent.noteSetting(
      'comments',
      this.messageComments.value.length ? this.messageComments.value : undefined,
      next
    )
    this.messageComments.value = next
    await this.save()
  }

  /** Takes a comment off this chat. False when it was not on it. */
  async removeMessageComment(id: string): Promise<boolean> {
    const kept = this.messageComments.value.filter((comment) => comment.id !== id)
    if (kept.length === this.messageComments.value.length) return false
    this.persistence.metadataIntent.noteSetting(
      'comments',
      this.messageComments.value,
      kept.length ? kept : undefined
    )
    this.messageComments.value = kept
    await this.save()
    return true
  }

  /** One sentence on what this chat did, for the card under a note it changed. */
  public readonly recap = ref('')

  setGeneratedRecap(recap: string): void {
    this.persistence.metadataIntent.noteSetting(
      'recap',
      this.recap.value || undefined,
      recap || undefined
    )
    this.recap.value = recap
  }

  noteInterceptorEdit(before: InterceptorEntry[] | null, after: InterceptorEntry[] | null): void {
    this.persistence.metadataIntent.noteSetting(
      'interceptors',
      before ?? undefined,
      after ?? undefined
    )
  }

  /** What the chat is about, for its card in the history. */
  public readonly summary = ref('')

  setGeneratedSummary(summary: string): void {
    this.persistence.metadataIntent.noteSetting(
      'summary',
      this.summary.value || undefined,
      summary || undefined
    )
    this.summary.value = summary
  }

  /** Set by `noteTouched`, read at the end of a turn to decide whether to recap. */
  wroteThisTurn = false

  private readonly hostRunLifetime = new AbortController()
  readonly hostRunSignal = this.hostRunLifetime.signal
  destroyed = false

  /**
   * True once `destroy()` has run. Anything holding a session it does not own — the comment
   * service holds the ones it handed to `ChatService` — checks this before answering from it,
   * because a closed tab leaves a session that reports state nothing will ever update again.
   */
  get isDestroyed(): boolean {
    return this.destroyed
  }
  /** How many delegations deep this run sits. 0 for a chat a person opened. */
  public readonly depth: number
  public readonly root: ChatSession
  public depthLimit = Number.POSITIVE_INFINITY
  public delegatedRuns = 0
  public skillCeiling: ReadonlySet<string> | undefined
  public githubConnectionCeiling: Record<string, ToolMode> | undefined
  /** Where a run came from, so its branch can be shown in the right place. */
  public readonly parent: SessionParent | null
  /** A run persists through its coordinator, never through ChatStorage. */
  readonly onPersist: (() => void) | null

  constructor(
    readonly chatService: ChatService,
    id?: string,
    options: SessionOptions = {}
  ) {
    this.id = id || nanoid()
    this.delegateHost = options.delegateHost
    this.toolCeiling = options.toolCeiling
    this.kindRef = shallowRef(options.kind ?? 'chat')
    this.depth = options.depth ?? 0
    this.root = options.root ?? this
    this.wakes.fileTriggerChain = options.fileTriggerChain ?? []
    this.parent = options.parent ?? null
    this.onPersist = options.onPersist ?? null
    this.scopeResolver = new ScopeResolver()
    this.untrackScope = trackOpenScope(this)
    this.summarizer = new ChatSummarizer(this)
    this.interceptor = new ChatInterceptor(this)
    this.agentId.value = options.agentId || AgentRegistry.getInstance().defaultAgent()?.id || ''
    this.anchor.value = options.anchor ?? null
    this.effects = effectScope(true)
    this.effects.run(() => {
      watch(
        () => JSON.stringify(this.overrides.value.nodeScope),
        (_value, before) => {
          if (before !== undefined || hasNodeScope(this)) {
            reconcileNodeScopeApproval(this)
            nodeRepositoryToolsHost.revokeAll(this)
          }
        },
        { flush: 'sync' }
      )
      watch(
        [
          this.chatTitle,
          this.agentId,
          this.overrides,
          this.kindRef,
          this.anchor,
          this.touched,
          this.messageComments,
          this.queuedMessages,
          this.pendingToolCalls,
          this.recap,
          this.summary,
          this.customSystemPrompt,
          this.customSystemPromptNotePath,
          () => this.interceptor.override.value,
        ],
        () => {
          this.localRevision++
        },
        { deep: true, flush: 'sync' }
      )
      watch(this.currentChatFile, (file) => file && this.sending.joinQueue(), { flush: 'sync' })
      watch(
        [
          this.currentChatFile,
          () => {
            if (!this.currentChatFile.value) return '[]'
            return JSON.stringify(this.effectiveNodeScope.filter((entry) => entry.kind === 'host'))
          },
        ],
        ([file, grants], _, onCleanup) => {
          if (!file || grants === '[]') return
          let current = true
          const cleanups: (() => void)[] = []
          onCleanup(() => {
            current = false
            cleanups.forEach((cleanup) => cleanup())
          })
          void import('./tools/node/hostReadTools')
            .then(({ connectHostChatNodes }) => {
              if (!current) return
              return connectHostChatNodes(this, (cleanup) => {
                if (current) cleanups.push(cleanup)
                else cleanup()
              })
            })
            .catch((error: unknown) => console.debug('[Abele] Could not connect chat nodes', error))
        },
        { immediate: true }
      )
      watch([this.transcript.hostRunRevision, this.chatIdentityRef], ([revision], [previous]) => {
        if (!revision && !previous) return
        void import('./tools/node/hostReadTools')
          .then(({ restoreHostRuns }) => restoreHostRuns(this))
          .catch((error: unknown) =>
            console.debug('[Abele] Could not restore host command controls', error)
          )
      })
      this.attentionState.trackAttention()
      this.watchScope()
      this.watchCompaction()
      this.watchAnchoredNote()
    })
    this.syncScopeFromAgent()
    if (this.kind !== 'run') AgentsService.getInstance().track(this)
  }

  // ── Agent binding ──────────────────────────────────────────────

  /**
   * The reviewer this chat's agent asks for. A delegated run has none whatever its agent says:
   * nobody is there to read a draft, and a run that waited for one would never finish.
   */
  defaultInterceptors(): InterceptorEntry[] {
    if (this.kind === 'run') return []
    const agent = this.agent.value
    if (!agent) return []
    // Never the agent reading for itself, whatever the settings say.
    return entriesOf(agent).filter((e) => e.script || e.agentId !== agent.id)
  }

  private setOverride<K extends OverrideKey>(key: K, value: SessionOverrides[K]): void {
    this.editOverrides({ ...this.overrides.value, [key]: value })
  }

  /** Replaces the per-chat overrides and records the changed fields for a joined save. */
  editOverrides(overrides: SessionOverrides): void {
    this.persistence.metadataIntent.noteOverrides(
      this.overrides.value,
      overrides,
      this.agent.value ?? {}
    )
    this.overrides.value = overrides
  }

  isOverridden(key: OverrideKey): boolean {
    return this.overrides.value[key] !== undefined
  }

  /** Drops a per-chat value so the field follows the agent again. */
  clearOverride(key: OverrideKey): void {
    if (!this.isOverridden(key)) return

    const next = { ...this.overrides.value }
    delete next[key]
    if (key === 'scope') delete next.fullVaultAccess
    if (key === 'nodeScope') next.nodeScope = []
    if (key === 'toolModes')
      saveLocalNodeActionModes(this.nodeScopeIdentity ?? this.id, this.agentId.value, {})
    this.editOverrides(next)

    if (key === 'scope') {
      this.scopeResolver.forgetCreatedFiles()
      this.persistence.metadataIntent.noteScopeReset(this.agent.value?.fullVaultAccess ?? false)
      this.syncScopeFromAgent()
    }
  }

  /**
   * Points the chat at a different agent and says nothing about it.
   *
   * Overrides are dropped: they were expressed against the previous agent, and carrying, say,
   * a narrowed tool set onto an agent that never had those tools is meaningless.
   *
   * The half of `switchAgent` that leaves no trace, for a caller that may have to put the
   * binding back: the log only ever appends, so a divider written for a move that is then
   * undone can be taken out of memory but never out of the file.
   *
   * Returns whether anything moved, which is what a caller writing the divider itself has to
   * gate on: a chat already on that agent has not switched to it, and saying that it has puts
   * a line into the conversation for a thing that did not happen.
   */
  bindAgent(agentId: string, options: { keepNodeScope?: boolean } = {}): boolean {
    if (agentId === this.agentId.value) return false

    this.scopeResolver.forgetCreatedFiles()
    this.persistence.metadataIntent.noteAgentSwitch()
    this.agentId.value = agentId
    this.editOverrides(
      (options.keepNodeScope && hasNodeScope(this)) || this.overrides.value.nodeScope?.length === 0
        ? { nodeScope: this.overrides.value.nodeScope, nodeAccessVersion: 1 }
        : {}
    )
    this.syncScopeFromAgent()
    return true
  }

  /**
   * Puts back the per-chat values a binding dropped, the resolver with them.
   *
   * `bindAgent` clears the overrides because they were expressed against the agent being left
   * — but a move that had to be undone was never a move, and the narrowed scope or tool set
   * somebody set in this chat is theirs. The scope is re-read rather than only recorded: it
   * was applied to the resolver from the agent when the overrides went.
   */
  restoreOverrides(overrides: SessionOverrides): void {
    this.overrides.value = { ...overrides }
    this.syncScopeFromAgent()
  }

  recoveredOverrides(metadata: ChatMetadata, notifyMigration = true): SessionOverrides {
    const intent = this.persistence.metadataIntent
    const agentId = this.recoveredAgentId(metadata)
    const config = AbeleConfig.getInstance().ai
    const saved = { ...(metadata.overrides ?? this.legacyOverrides(metadata, config)) }
    if (intent.replacesAgentOverrides) {
      const local = { ...this.overrides.value }
      this.normalizeOverrides(local, agentId, notifyMigration)
      return local
    }
    this.normalizeOverrides(saved, agentId, notifyMigration)
    if (!this.matchesSavedAgent(metadata)) return saved
    const { vault } = GlobalStore.getInstance().app
    const overrides = intent.applyOverrides(
      saved,
      (path) => !!vault.getAbstractFileByPath(path),
      this.agent.value ?? {},
      this.overrides.value
    )
    this.normalizeOverrides(overrides, agentId, notifyMigration)
    return overrides
  }

  private resolveSavedAgentId(metadata: ChatMetadata | null | undefined): string | undefined {
    const registry = AgentRegistry.getInstance()
    const stored = metadata?.agentId ? registry.get(metadata.agentId) : undefined
    return stored?.id ?? registry.defaultAgent()?.id
  }

  matchesSavedAgent(metadata: ChatMetadata): boolean {
    return this.resolveSavedAgentId(metadata) === (this.agentId.value || undefined)
  }

  recoveredAgentId(metadata: ChatMetadata): string | undefined {
    if (this.persistence.metadataIntent.replacesAgentOverrides || this.matchesSavedAgent(metadata))
      return this.agentId.value || undefined
    return metadata.agentId
  }

  adoptJoinedOverrides(metadata: ChatMetadata, accessOnly = false): void {
    if (!this.matchesSavedAgent(metadata)) return
    const saved = this.recoveredOverrides(metadata, false)
    const intent = this.persistence.metadataIntent
    if (saved.scope && !intent.replacesScope)
      saved.scope = settleScope(saved.scope, metadata.scopeMarks).scope
    const previous = this.overrides.value
    const local = restrictChatAccess(previous, saved, this.agent.value ?? {})
    if (!accessOnly) {
      for (const key of ['providerId', 'modelId', 'reasoningEffort', 'prompts'] as const) {
        if (saved[key] === undefined) delete local[key]
        else Object.assign(local, { [key]: saved[key] })
      }
    }
    if (sameSetting(previous, local)) return
    intent.observeAccess(previous, local)
    this.overrides.value = local
    if (
      !sameSetting(previous.scope, local.scope) ||
      previous.fullVaultAccess !== local.fullVaultAccess
    )
      this.syncScopeFromAgent()
  }

  /**
   * The record of a switch: a divider, the way a mid-chat model switch already leaves one —
   * the rest of the conversation was answered by something else, and that should be visible.
   *
   * Separate from the binding so that a caller whose move has to be persisted before it counts
   * can write it once the file has taken the change, and not at all if it has not.
   */
  noteAgentSwitch(agentId: string): void {
    const target = AgentRegistry.getInstance().get(agentId)
    if (!target || this.allChatMessages.length === 0) return

    this.appendChatMessage({
      id: nanoid(),
      role: 'system',
      content: `Agent: ${target.name}`,
      timestamp: Date.now(),
    })
    this.updateVisibleMessages()
    this.markDirty()
  }

  /** Points the chat at a different agent, and leaves the divider saying so. */
  switchAgent(agentId: string): void {
    if (!this.bindAgent(agentId)) return

    this.noteAgentSwitch(agentId)
  }

  /**
   * Keeps the scope resolver in step with the agent until this chat edits it.
   *
   * Scope cannot be a computed — `ScopeResolver` owns real state and resolves groups against
   * the vault — so it is mirrored instead, in both directions: agent edits flow down while the
   * chat has no scope override, and the first edit made here records one and stops the mirror.
   */
  private watchScope(): void {
    watch(
      () => JSON.stringify(this.overrides.value.scope),
      () => (this.scopeMarks = undefined),
      { flush: 'sync' }
    )

    watch(
      () => this.agent.value?.scope,
      () => {
        if (!this.isOverridden('scope')) this.syncScopeFromAgent()
      },
      // Synchronous on purpose: a tool call checks scope the moment it runs, so a deferred
      // sync would leave a window where the agent says one thing and the resolver another.
      { deep: true, flush: 'sync' }
    )

    watch(
      [this.scopeResolver.entries, this.scopeResolver.fullVaultAccess],
      () => {
        if (this.syncingScope) return
        this.pruneUnsureScope(
          this.scopeResolver.entries.value,
          this.scopeResolver.fullVaultAccess.value
        )
        this.editOverrides({
          ...this.overrides.value,
          scope: [...this.scopeResolver.entries.value],
          fullVaultAccess: this.scopeResolver.fullVaultAccess.value,
        })
      },
      { deep: true, flush: 'sync' }
    )
  }

  /**
   * Gives what was typed during a compaction a turn once it is over.
   *
   * Compaction is the other thing that makes a chat busy, and unlike a turn it has no loop to
   * hand a queued message to. It also runs detached from the turn that starts it, so that turn
   * has already drained the queue and finished by the time anything is typed into it — which
   * left such a message waiting for the next one sent by hand. Watching the flag rather than
   * draining where compaction is started covers the manual one too.
   */
  private watchCompaction(): void {
    // Both edges: `drainQueue` is the one that knows a chat still compacting is not ready.
    watch(this.isCompacting, () => {
      this.drainQueue().catch((error) => console.error('[Abele] Queued message not sent', error))
    })
  }

  /**
   * A comment whose note is renamed keeps that note in scope.
   *
   * `applyScope` is the only place the anchored file is added, so a rename that rewrote the
   * anchor would otherwise leave the resolver naming a path the vault no longer has. Watched
   * on the path rather than on the anchor: `edit_selection` replaces the anchor on every write
   * to move the quote, and rebuilding the scope for that would be waste.
   */
  private watchAnchoredNote(): void {
    // Synchronous, like `watchScope`: the resolver is read by the next tool call, and a scope
    // that is only correct after a microtask is a scope that is wrong when it is asked.
    watch(
      () => this.anchor.value?.note,
      () => this.syncScopeFromAgent(),
      { flush: 'sync' }
    )
  }

  /** What this chat may reach goes with a file that is renamed; its agent's own access does too. */
  followScopeRename(from: string, to: string): void {
    this.scopeResolver.followCeilingRename(from, to)
    const own = this.overrides.value.scope
    const scope = own && renamedScope(own, from, to)
    const intent = this.persistence.metadataIntent
    if (scope === own && !intent.scopeEditFollowsRename(from, to)) return
    intent.noteScopeRename(from, to)
    if (scope !== own) {
      this.overrides.value = { ...this.overrides.value, scope }
      this.syncScopeFromAgent()
    }
    if (this.kind === 'run' || this.currentChatFile.value) this.markDirty()
  }

  /** The access a file holds, after the renames made since it was saved. */
  private settleSavedScope(overrides: SessionOverrides, marks?: ScopeMarks): void {
    this.unsureScope.value = []
    if (overrides.scope === undefined) return
    const { scope, unsure } = settleScope(overrides.scope, marks)
    overrides.scope = scope
    if (overrides.fullVaultAccess) return
    const saved = Array.isArray(marks?.unsure) ? marks.unsure : []
    this.unsureScope.value = [
      ...new Map([...saved, ...unsure].map((entry) => [entry.path, entry])).values(),
    ]
    const say = (key: 'chat.accessUnsure' | 'chat.accessMissing', paths: string[]) => {
      console.debug('[Abele] Chat access', key, this.currentChatFile.value?.path, paths)
    }
    if (unsure.length)
      say(
        'chat.accessUnsure',
        unsure.map((entry) => entry.path)
      )
    const { app } = GlobalStore.getInstance()
    if (app.workspace?.layoutReady === false) return
    const offloads = tokenOffloadsOf(app.vault, pathCoordinatorOf(app.vault))
    const missing = scope
      .filter((entry) => entry.type === 'file' || entry.type === 'folder')
      .map((entry) => entry.path)
      .filter(
        (path) => path && !app.vault.getAbstractFileByPath(path) && !offloads.isOffloaded(path)
      )
    if (missing.length) say('chat.accessMissing', missing)
  }

  private syncScopeFromAgent(): void {
    const entries = this.overrides.value.scope ?? this.agent.value?.scope ?? []
    const fullVault =
      this.overrides.value.fullVaultAccess ?? this.agent.value?.fullVaultAccess ?? false
    this.applyScope(entries, fullVault)
  }

  /** Restrict a run to the delegating parent's access, beneath its own selected scope. */
  applyRunScope(
    entries: ScopeEntry[],
    fullVaultAccess: boolean,
    ceiling: ScopeResolver,
    inheritCreatedFiles = false
  ): void {
    this.scopeResolver.forgetCreatedFiles()
    this.overrides.value = { ...this.overrides.value, scope: [...entries], fullVaultAccess }
    this.applyScope(entries, fullVaultAccess)
    this.scopeResolver.setCeiling(ceiling, inheritCreatedFiles)
  }

  offeredSkills() {
    return offeredSkills(this.agent.value, this.scopeResolver, this.skillCeiling)
  }

  offeredSkillNames(): ReadonlySet<string> {
    return new Set(this.offeredSkills().map((skill) => skill.name))
  }

  /** Per-connection rights are runtime-bound too, not just the GitHub tool switches. */
  githubAgent(): AgentDefinition | null {
    const agent = this.agent.value
    if (!agent || !this.githubConnectionCeiling) return agent
    const modes: Record<string, ToolMode> = {}
    const rank = { off: 0, ask: 1, auto: 2 }
    for (const id of Object.keys(agent.githubConnections ?? {})) {
      const own = agent.githubConnections?.[id] ?? 'off'
      const parent = this.githubConnectionCeiling[id] ?? 'off'
      modes[id] = rank[own] <= rank[parent] ? own : parent
    }
    return { ...agent, githubConnections: modes }
  }

  /** The text the conversation ended on — what a delegated run reports back. */
  lastAssistantText(): string {
    for (let i = this.allChatMessages.length - 1; i >= 0; i--) {
      const msg = this.allChatMessages[i]
      if (msg.role === 'assistant' && msg.content.trim()) return msg.content.trim()
    }
    return ''
  }

  dismissUnsureScope(entry: ScopeEntry): void {
    this.unsureScope.value = this.unsureScope.value.filter((candidate) => candidate !== entry)
    this.markDirty()
  }

  private pruneUnsureScope(entries: ScopeEntry[], fullVaultAccess: boolean): void {
    if (!this.unsureScope.value.length) return
    const granted = new Set(entries.map((entry) => entry.path))
    this.unsureScope.value = fullVaultAccess
      ? []
      : this.unsureScope.value.filter((entry) => !granted.has(entry.path))
  }

  /** Replaces the resolver contents without the change reading as a user edit. */
  private applyScope(entries: ScopeEntry[], fullVaultAccess: boolean): void {
    this.pruneUnsureScope(entries, fullVaultAccess)
    const anchor = this.anchor.value
    const effective =
      anchor &&
      !anchor.message &&
      !entries.some((entry) => entry.type === 'file' && entry.path === anchor.note)
        ? [...entries, { type: 'file', path: anchor.note }]
        : entries
    if (
      fullVaultAccess === this.scopeResolver.fullVaultAccess.value &&
      sameSetting(effective, this.scopeResolver.entries.value)
    )
      return
    this.syncingScope = true
    try {
      this.scopeResolver.clear()
      this.scopeResolver.setFullVaultAccess(fullVaultAccess)
      for (const entry of entries) {
        switch (entry.type) {
          case 'file':
            this.scopeResolver.addFile(entry.path)
            break
          case 'folder':
            this.scopeResolver.addFolder(entry.path)
            break
          case 'pattern':
            this.scopeResolver.addPattern(entry.path)
            break
          case 'group':
            this.scopeResolver.addGroup(entry.path)
            break
        }
      }

      // The note a comment is anchored to is part of what the session *is*, not something
      // anyone chose in it — so it goes on top of the agent's scope and survives a switch,
      // and it is added inside `syncingScope` so it is never recorded as an override.
      // Not a chat, though: a comment on an answer is told about that chat in its prompt, and a
      // chat reaches another agent only as the words said in it, never as a file it may read.
      if (this.anchor.value && !this.anchor.value.message) {
        this.scopeResolver.addFile(this.anchor.value.note)
      }
    } finally {
      this.syncingScope = false
    }
  }

  // ── SummarizerHost ─────────────────────────────────────────────

  messagesForModel(): Message[] {
    return this.getMessagesForModel()
  }

  async compactionContext(): Promise<{ systemPrompt: string; promptCacheKey: string }> {
    if (this.displayPages) await this.ensureModelHistory()
    this.chatIdentity ??= crypto.randomUUID()
    return {
      systemPrompt: await this.chatService.getSystemPrompt(this),
      promptCacheKey: chatPromptCacheKey(this.chatIdentity),
    }
  }

  toolDefs(): ToolDefinition[] {
    return this.getTools().map((translationItem) => ({
      name: translationItem.name,
      description: translationItem.description,
      parameters: translationItem.parameters,
    }))
  }

  hasInternalMessages(): boolean {
    return this.displayPages?.hasInternalMessages || this.allInternalMessages.length > 0
  }

  /**
   * Records a compaction summary in both places it has to appear: as a divider the user sees,
   * and as an internal system marker that `getMessagesForModel` truncates the history at.
   */
  applyCompactSummary(
    summary: string,
    retained: Message[] = [],
    counts?: ChatMessage['compactionCounts']
  ): void {
    if (this.hasListenerData) summary = LISTENER_AUTHORITY + '\n' + summary
    // Older records relied on the original bubble id for provenance.
    const sources = new Map(this.messages.value.map((message) => [message.id, message]))
    // What was read before the summary is out of the model's sight from here on.
    this.readGuard.settle()
    const divider: ChatMessage = {
      id: nanoid(),
      role: 'system',
      content: summary,
      compactionCounts: counts,
      timestamp: Date.now(),
    }
    this.appendChatMessage(divider)
    this.updateVisibleMessages()

    this.rememberInternal({
      role: 'system',
      content: `${ChatSummarizer.COMPACT_MARKER}\n\n${summary}`,
      timestamp: Date.now(),
      chatMessageId: divider.id,
    })
    // Keep the unfinished exchange verbatim after the marker. Link these copies to the
    // divider, so rewinding before it sees the original exchange once, not twice.
    this.rememberInternal(
      ...retained
        // Corrections are re-projected from the reviewed reply. Copying them under the
        // divider's id would hide their source id and make the next projection duplicate them.
        .filter(
          (message) =>
            !isReplyCorrection(message) &&
            !isBindingAnnotation(message) &&
            (message.role !== 'system' || message.compactionNotice === undefined)
        )
        .map((message): Message => {
          const copy = { ...message, chatMessageId: divider.id }
          if (copy.role === 'user' && !copy.provenance && message.chatMessageId) {
            const source = sources.get(message.chatMessageId)
            if (source?.role === 'tool-call') copy.provenance = 'tool-injection'
            else if (source?.fromSession || source?.sessionMark?.kind === 'notice')
              copy.provenance = 'chat-wake'
          }
          return copy
        })
    )
  }

  backgroundSignal(): AbortSignal {
    return this.getBackgroundSignal()
  }

  auxiliaryModel(): ModelConfig {
    return this.chatService.getAuxiliaryModelConfig(this)
  }

  activeModel(): ModelConfig | null {
    return this.resolveModel()
  }

  /**
   * The model this chat will actually send to, with any per-chat override applied.
   *
   * Returns null when it cannot be resolved rather than substituting whatever model happens to
   * be first: a chat quietly running on the wrong model is worse than one that says it cannot
   * start.
   */
  resolveModel(options: { fallback?: boolean } = {}): ModelConfig | null {
    const agent = this.agent.value
    if (!agent) return null

    const effective: AgentDefinition = options.fallback
      ? agent
      : { ...agent, providerId: this.activeProviderId.value, modelId: this.activeModelId.value }

    return AgentRegistry.getInstance().resolveModel(effective, options)
  }

  /**
   * Sends the conversation again, unchanged, after a failed request.
   *
   * Nothing is appended: the failure produced no assistant turn, so the history the model needs
   * is exactly what it was a moment ago.
   */
  async retryRequest(): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory()
    // Pressing it during a countdown means now, not in eight seconds.
    this.cancelAutoRetry()
    if (
      this.turn.startingTurns.value ||
      this.isStreaming.value ||
      this.isExecutingTool.value ||
      this.isCompacting.value
    )
      return
    if (this.allInternalMessages.length === 0) return

    const retryCompaction = this.summarizer.hasFailedCompaction
    this.errorPresentation.value = null
    this.error.value = null
    try {
      if (retryCompaction) {
        await this.compact()
        return
      }
      await this.runAgentLoop()
      // A turn just ended: a natural point to be sure the disk has it.
      await this.save()
      await this.checkAnswer()
    } finally {
      await this.drainQueue()
    }
  }

  /** Whether a fallback model is configured, so the UI knows to offer it after a failure. */
  get hasFallbackModel(): boolean {
    return Boolean(this.resolveModel({ fallback: true }))
  }

  /** Moves this chat onto the agent's fallback model and leaves it there. */
  useFallbackModel(): boolean {
    const agent = this.agent.value
    const fallback = this.resolveModel({ fallback: true })
    if (!agent || !fallback) return false

    this.activeProviderId.value = agent.fallbackProviderId ?? ''
    this.activeModelId.value = agent.fallbackModelId ?? ''
    return true
  }

  async saveAccessAsAgentDefault(): Promise<void> {
    const agent = this.agent.value
    if (!agent) throw new Error('Choose an agent before saving access defaults')
    AgentRegistry.getInstance().update(agent.id, {
      scope: this.scopeResolver.entries.value.map((entry) => ({ ...entry })),
      fullVaultAccess: this.scopeResolver.fullVaultAccess.value,
      nodeAccessVersion: 1,
      nodeScope: JSON.parse(JSON.stringify(this.effectiveNodeScope)),
      permissionMode: this.permissionMode.value,
      toolModes: { ...this.toolModes.value },
    })
    await AbeleConfig.getInstance().saveSettings()
  }

  /** Summarizes the conversation so far and continues from the summary. */
  async compact(): Promise<void> {
    await this.ensureModelHistory()
    if (this.isBusy || this.isMidTurn) {
      new Notice(t('streamB.theChatIsBusyStopItOr.62cfb3', { v0: '/compact' }))
      return
    }
    this.turn.retryStoppedByMessage = false
    this.errorPresentation.value = null
    return this.summarizer.compact()
  }

  getToolPermissionKey(toolName: string, toolCallId?: string): string {
    if (toolCallId && toolName.startsWith('mcp_')) {
      const call = this.pendingToolCalls.value.find(
        (tc) => tc.id === toolCallId && tc.name === toolName
      )
      return call?.permissionKey ?? unresolvedMcpPermissionKey(toolName)
    }
    return toolPermissionKey(toolName, AbeleConfig.getInstance().ai.mcpServers)
  }

  getToolMode(toolName: string, toolCallId?: string): ToolMode {
    if (
      toolName === 'manage_background_tasks' &&
      (this.getToolMode('fetch') !== 'off' || this.toolset.hasBackgroundScriptTools())
    )
      return this.needsApproval(toolName) ? 'ask' : 'auto'
    if (isNodeDelegateInstruction(toolName))
      return nodeToolAccess(toolName, this.effectiveNodeScope)
        ? this.getToolMode('delegate')
        : 'off'
    const nodeAccess = nodeToolAccess(toolName, this.effectiveNodeScope)
    if (nodeAccess !== undefined)
      return nodeAccess ? (this.needsApproval(toolName) ? 'ask' : 'auto') : 'off'
    if (toolName === ANSWER_FORM_TOOL) return answerFormMode(this.toolModes.value)
    const saved = this.toolModes.value[this.getToolPermissionKey(toolName, toolCallId)]
    if (saved !== undefined) return saved
    return defaultChatToolMode(toolName, this.agent.value?.toolModes)
  }

  // ── Tree helpers ─────────────────────────────────────────────────

  recordNodeCommandOperation(callId: string, operation: string): void {
    this.updateChatMessage(
      (message) => message.role === 'tool-call' && message.toolCallId === callId,
      (message) => ({ ...message, nodeCommandOperation: operation })
    )
    this.markDirty()
  }

  linkInternalMessages(newMsgs: Message[]): void {
    linkToBubbles(this.messages.value, newMsgs)
  }

  // ── Public API ──────────────────────────────────────────────────

  /**
   * Words the person put into the conversation without asking the agent anything.
   *
   * This is the first half of `sendMessage` and nothing else: the bubble appears, the message
   * joins the history the model is built from, the file is written. No loop, no title, no
   * compaction — nothing that would make a request. Whatever is asked next carries the notes
   * with it as ordinary user turns, which is the point of keeping them here rather than
   * somewhere the agent will never see them.
   *
   * `sendMessage` cannot do this with a flag: everything after the push is what it is for.
   *
   * Returns whether the note was kept, so a caller can say why it was not.
   */
  async addUserNote(content: string, replyTo?: ChatReplyTo[]): Promise<boolean> {
    // Nothing may be pushed into the middle of a turn — see `isMidTurn`. `sendMessage` can
    // queue instead; a note has nothing to be queued for, since nothing is going to run.
    if (this.isMidTurn) return false

    const text = replyTo?.length ? content : content.trim()
    if (!text.trim() && !replyTo?.length) return false

    this.rememberInternal(await this.userMessage(text, undefined, false, replyTo))
    await this.save()
    return true
  }

  async prepareBackgroundBranch(): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory(false)
  }

  ownsBackgroundBranch(anchor?: string): boolean {
    return (
      !anchor ||
      this.displayPages?.phone?.onLinearPath?.(anchor) ||
      (this.activeLeafId !== null &&
        getPathToLeaf(this.allChatMessages, this.activeLeafId).some(
          (message) => message.id === anchor
        ))
    )
  }

  backgroundMessages() {
    const earlier = this.displayPages?.phone?.earlier
    if (!earlier?.length) return this.allChatMessages
    // A fetched page supersedes its original projection. New attempts come last.
    const loaded = new Set(this.allChatMessages.map((message) => message.id))
    return [...earlier.filter((message) => !loaded.has(message.id)), ...this.allChatMessages]
  }

  wakeForBackgroundTasks(owner: string, batch: WakeBatch, verify: () => boolean): Promise<boolean> {
    return deliverBackgroundWake(this, owner, batch, verify)
  }

  /**
   * The work a finished turn leaves behind: a title, a summary, a recap, a compaction.
   */
  async afterTurn(): Promise<void> {
    const sequential = AbeleConfig.getInstance().ai.sequentialAuxiliary

    // A run is never listed anywhere, so naming it would be a request nobody reads the answer to.
    const wantsTitle =
      this.kind === 'chat' && ChatSession.TITLE_GENERATION_TRIGGERS.includes(this.userMessageCount)
    if (wantsTitle) {
      if (sequential) {
        await this.summarizer.generateTitle()
      } else {
        this.summarizer.generateTitle().catch(() => {
          return
        })
      }
    }

    if (this.kind === 'chat' && ChatSession.SUMMARY_TRIGGERS.includes(this.userMessageCount)) {
      if (sequential) await this.summarizer.generateSummary()
      else {
        this.summarizer.generateSummary().catch(() => {
          return
        })
      }
    }

    // A recap describes what the chat did to a note, so unlike a title it is regenerated on
    // every turn that wrote, not once. The mirror follows it, since the sentence is part of
    // what the card under the note shows.
    if (this.wantsRecap()) {
      if (sequential) await this.summarizer.generateRecap()
      else {
        this.summarizer.generateRecap().catch(() => {
          return
        })
      }
      // Ahead of the recap rather than after it: the links are already known, and the
      // sentence, when it lands, mirrors itself through the save `generateRecap` makes.
      this.mirrorNoteLinks()
    }

    if (this.turnAborted) return
    if (sequential) {
      await this.summarizer.autoCompactIfNeeded()
    } else {
      const completion = this.summarizer.autoCompactIfNeeded().catch(() => {
        return
      })
      if (this.kind === 'run') this.runPostTurn = completion
    }
  }

  /** Detached work that can still use a run's history after its send has returned. */
  runPostTurnCompletion(): Promise<void> | null {
    return this.runPostTurn
  }

  abortToolExecution(): void {
    // The tool Stop button stops the parent too, including queued wakes and mailbox waiters.
    this.abort()
  }

  // ── Questions tool ──────────────────────────────────────────────

  async injectSkill(skillName: string, args?: string, accepted?: () => void): Promise<void> {
    // Not accepted while a turn is unfinished: the composer keeps the command, and it says why.
    const refused = () => {
      if (!this.isBusy && !this.isMidTurn) return false
      new Notice(t('streamB.theChatIsBusyStopItOr.62cfb3', { v0: 'retry' }))
      return true
    }
    if (refused()) return

    const generation = this.generation
    const content = await loadSkillContent(skillName, composerSkills(this.scopeResolver))
    if (!content || this.destroyed || generation !== this.generation) return
    if (this.displayPages?.phone) await this.ensureModelHistory()
    if (this.destroyed || generation !== this.generation || refused()) return
    accepted?.()

    const chatMsg: ChatMessage = {
      id: nanoid(),
      role: 'system',
      content: `Skill loaded: ${skillName}`,
      timestamp: Date.now(),
    }
    this.appendChatMessage(chatMsg)
    this.updateVisibleMessages()

    this.rememberInternal({
      role: 'system',
      content: `[Skill: ${skillName}]\n\n${content}`,
      timestamp: Date.now(),
      chatMessageId: chatMsg.id,
    })

    if (args?.trim()) {
      await this.sendMessage(args.trim())
    } else {
      this.markDirty()
    }
  }

  /**
   * Ends a reply that is being written, as Stop does, so a closing tab saves the text shown.
   * Queued messages stay with the chat. The tab service pauses its background activity.
   * Saving waits for the stopped reply to settle.
   */
  async stopReplyForClose(): Promise<void> {
    if (!this.isStreaming.value || !(this.streamingContent.value || this.streamingThinking.value))
      return
    this.stopTurn(true)
    // The stopped turn makes a save of its own as it ends; closing must not trip over it.
    do await this.flush()
    while (
      (this.persistence.dirty || this.persistence.writing !== null) &&
      !this.persistence.persistFailed &&
      !this.replyEdits.bindingWriteBlocked
    )
  }

  abort(): void {
    this.abandonForms('chat-stopped')
    this.stopTurn(false)
  }

  /** Scripts this chat left waiting for an answer are told that nobody is answering. */
  abandonForms(how: FormAbandoned): void {
    waitingForms.abandon(chatFormOwner(this.id), how)
  }

  private stopTurn(closing: boolean): void {
    const wasAborted = this.turnAborted
    if (closing) this.sending.stoppedQueuePreparation = true
    if (this.sending.queuePreparation && this.queuedMessages.value.length)
      this.sending.stoppedQueuePreparation = true
    const wasRunning =
      !this.destroyed &&
      !this.turnAborted &&
      (this.isStreaming.value ||
        this.isExecutingTool.value ||
        this.pendingToolCalls.value.length > 0)
    if (wasRunning) {
      if (this.turn.agentLoop) {
        this.turn.stopMarkPending = true
        // The loop may have returned already while its final checkpoint is still pending.
        // A paused approval queue has its own admission save and cannot wait on itself.
        if (
          (this.turn.agentLoop.isRunning || !this.pendingToolCalls.value.length) &&
          !this.turn.stoppedLoopSettlement
        ) {
          let resolve!: () => void
          const promise = new Promise<void>((done) => {
            resolve = done
          })
          this.turn.stoppedLoopSettlement = { promise, resolve }
        }
      } else this.turn.appendStopMark()
    }
    this.wakes.delegationWakeStopped = true
    ++this.wakes.delegationStopEpoch
    const parent = this.delegationParentId
    if (parent && !closing && (wasRunning || this.turn.startingTurns.value > 0))
      pauseBackgroundWakes(parent)
    if (parent)
      void NodeService.stopDelegationWaiters(parent).catch((error) => {
        console.error('[Abele] Could not clear delegation waiters on Stop', error)
      })
    this.turnAborted = true
    this.cancelAutoRetry()
    this.abortQuestions()
    this.turn.turnAbortController?.abort()
    this.sending.queuePreparation?.abort()
    this.turn.agentLoop?.abort()
    this.approvals.toolAbortController?.abort()
    // A script deciding about a message stops too; the message is kept back as a draft.
    this.interceptor.abort()
    this.turnPolicy.clear()
    // A displayed approval queue belongs to a finished loop. Settle it here; a running
    // manual call settles when its execution returns, preserving any completed result.
    for (const call of this.destroyed ? [] : [...this.pendingToolCalls.value]) {
      if (this.attention.value.tools?.[call.id] !== 'executing')
        this.approvals.settleInterruptedCall(call, 'not-run')
    }
    if (!this.destroyed && (this.isStreaming.value || this.isExecutingTool.value)) {
      // A non-cancellable call can still be settling. Save completed work and stop outcomes
      // now, without waiting for it or manufacturing a tool-produced result.
      const path = this.messages.value
      const outstanding = new Map<string, ToolCallContent>()
      for (const message of getInternalMessagesForPath(path, this.allInternalMessages)) {
        if (message.role === 'assistant')
          for (const block of message.content)
            if (block.type === 'toolCall') outstanding.set(block.id, block)
        if (message.role === 'toolResult') outstanding.delete(message.toolCallId)
      }
      for (const call of outstanding.values()) {
        const assistantIndex = path.findLastIndex((m) => m.role === 'assistant')
        const shown = path.slice(assistantIndex + 1).findLast((m) => m.toolCallId === call.id)
        const phase =
          shown?.toolExecution ?? (shown?.toolStatus === 'approved' ? 'interrupted' : 'not-run')
        this.approvals.showInterruptedCall(call, phase)
      }
      this.markDirty()
    }
    // Stay busy until the old loop has committed its partial history and released its tools.
    // Stopping stops what was lined up behind it too. Whoever stopped it keeps the text —
    // the chat hands it back to the input rather than dropping it.
    if (this.queuedMessages.value.length && !this.destroyed) this.markDirty()
    // A batch preparing attachments still belongs to the queue. Direct Stop callers may
    // not have taken it back to the composer; keep it recoverable and do not auto-send it.
    if (this.destroyed) this.queuedMessages.value = []
    else if (!closing && !this.sending.queuePreparation && !wasAborted)
      this.sending.takeQueuedMessages()
    else this.sending.currentQueuedMessages()
  }

  // ── Reset (new chat within this session / tab) ─────────────────

  async reset(): Promise<void> {
    // What cannot be saved is not thrown away for a new conversation: the old one stays.
    if (this.kind !== 'run' && !this.destroyed && this.allChatMessages.length) {
      if (this.dirty || this.unsaved.value) await this.flush()
      if (this.unsaved.value)
        await this.saveForRelease().catch(async (error) => {
          // Its own file refused it: the old chat may go once the separate one holds it all.
          if (this.losesUnsaved) await this.save()
          if (this.losesUnsaved) throw error
        })
    }
    this.preparingClone.value = false
    this.draft.value.imports?.retire()
    this.draft.value = { text: '', attachments: [] }
    this.conversationVersion.value++
    await this.save()
    // After the last save of the old chat, whose refusal says nothing about the new one.
    this.persistence.startAnew()
    this.scopeResolver.forgetCreatedFiles()
    this.approvalFailure.value = null
    this.attentionState.ownStarts.clear()
    this.attentionState.answeredCalls.clear()
    this.transcript.displayPages = null
    this.archivedMessageCount.value = 0
    this.sending.leaveQueue()
    await this.rewindLog?.flush()
    this.rewindLog = null
    this.log.forget()
    this.dirty = false
    this.readGuard.settle()
    this.results.settle()
    this.abandonForms('chat-closed')
    this.abort()
    this.abortBackground()
    if (this.root === this) this.delegatedRuns = 0
    this.allInternalMessages = []
    this.allChatMessages = []
    this.toolset.initialSections = []
    this.activeLeafId = null
    this.transcript.pendingBranchCut = undefined
    this.messages.value = []
    this.allMessages.value = []
    this.transcript.navigationIndex.value = null
    this.transcript.hostRunRevision.value = 0
    this.streamingContent.value = ''
    this.streamingThinking.value = ''
    this.pendingToolCalls.value = []
    for (const agent of this.pendingNodeActionAgents) saveLocalNodeActionModes(this.id, agent, {})
    this.pendingNodeActionAgents.clear()
    this.currentChatFile.value = null
    this.accessFolder.value = null
    this.errorPresentation.value = null
    this.error.value = null
    this.attention.value = {}
    this.attentionState.committedAttention = {}
    this.transcript.userMessageCount = 0
    this.chatTitle.value = ''
    this.manualTitle.value = false
    this.chatCreated = ''
    this.chatIdentity = undefined
    this.commentIdentity = undefined
    this.replyEdits.bindingRecovery = undefined
    this.replyEdits.bindingWriteBlocked = false
    this.turn.lastModelId = ''
    this.customSystemPrompt.value = ''
    this.customSystemPromptNotePath.value = ''
    this.interceptor.abort()
    this.interceptor.override.value = null
    this.interceptor.error.value = null
    this.agentId.value = AgentRegistry.getInstance().defaultAgent()?.id ?? ''
    this.overrides.value = {}
    this.anchor.value = null
    this.touched.value = []
    this.messageComments.value = []
    this.recap.value = ''
    this.summary.value = ''
    this.wroteThisTurn = false
    // The summarizer outlives the conversation — one per tab, not one per chat.
    this.summarizer.forgetRecap()
    this.syncScopeFromAgent()
  }

  /**
   * Restores which agent a chat runs on and what it changed relative to that agent.
   *
   * Chats saved before agents existed carry a full snapshot — model, permission mode, tool
   * modes, scope — that was a copy of the global defaults at the moment the chat started, not
   * a deliberate choice. They are restored as overrides rather than left to track the agent:
   * turning them live would silently change how an old conversation behaves when reopened,
   * which is exactly the surprise this design is meant to avoid.
   */
  private restoreAgentBinding(metadata: ChatMetadata | null | undefined): boolean {
    this.scopeResolver.forgetCreatedFiles()
    const registry = AgentRegistry.getInstance()
    const config = AbeleConfig.getInstance().ai

    const storedAgent = metadata?.agentId ? registry.get(metadata.agentId) : null
    this.agentId.value = this.resolveSavedAgentId(metadata) ?? ''

    if (metadata?.agentId && !storedAgent) {
      console.warn(
        `[Abele] Chat references a deleted agent (${metadata.agentId}); falling back to the default`
      )
    }

    const overrides = metadata?.overrides
      ? { ...metadata.overrides }
      : metadata
        ? this.legacyOverrides(metadata, config)
        : {}
    const migrated = metadata ? this.normalizeOverrides(overrides, this.agentId.value) : false
    this.savedScope = overrides.scope
    this.settleSavedScope(overrides, metadata?.scopeMarks)
    this.overrides.value = overrides
    this.scopeMarks = metadata?.scopeMarks
    this.syncScopeFromAgent()
    return migrated
  }

  private normalizeOverrides(
    overrides: SessionOverrides,
    agentId?: string,
    notifyMigration = true
  ): boolean {
    const config = AbeleConfig.getInstance().ai
    let migrated = false
    if (overrides.toolModes) {
      const result = migrateMcpModes(
        overrides.toolModes,
        config.mcpServers,
        config.mcpLegacyToolMap ?? {}
      )
      overrides.toolModes = result.modes
      migrated = result.changed
      if (notifyMigration) notifyMcpPermissionReset(result.reset)
    }
    if (overrides.nodeAccessVersion !== 1) {
      const registry = AgentRegistry.getInstance()
      const agent = (agentId ? registry.get(agentId) : null) ?? registry.defaultAgent()
      const legacyModes = nodeActionModes(
        overrides.toolModes ?? {},
        localNodeActionModes(this.nodeScopeIdentity ?? this.id, agent?.id ?? ''),
        agent?.toolModes ?? {}
      )
      const inherited = this.chatService?.folders
        ? this.inheritedNodeScopes.flatMap((source) => source.entries)
        : []
      const previous = overrides.nodeScope ?? []
      const next = migrateNodeAccess(
        previous,
        { ...overrides.toolModes, ...legacyModes },
        inherited
      )
      if (overrides.nodeScope || next.length) {
        overrides.nodeScope = next
        overrides.nodeAccessVersion = 1
        migrated = true
      }
    }
    return migrated
  }

  /**
   * A chat that saved a reviewer keeps it as its own choice — that is what it was saved as,
   * before agents had one to offer. A chat that saved none follows its agent: nothing was ever
   * chosen there, and before this build no agent had a reviewer to follow.
   *
   * `activeInterceptorId` is what pre-agent chats stored. Migration reuses each interceptor's
   * own id as its agent id, so the old value maps across unchanged.
   */
  private restoreInterceptor(metadata: ChatMetadata | null | undefined): void {
    this.interceptor.override.value = this.savedInterceptors(metadata) ?? null
  }

  savedInterceptors(metadata: ChatMetadata | null | undefined): InterceptorEntry[] | undefined {
    // A chat saved with a list of its own runs that list.
    if (metadata && metadata.interceptors !== undefined) {
      return normaliseEntries(metadata.interceptors).entries
    }
    const stored = metadata?.interceptorAgentId ?? (metadata?.activeInterceptorId || undefined)
    const script = metadata?.interceptorScript
    if (typeof stored !== 'string' && typeof script !== 'string') {
      return undefined
    }
    // The single interceptor of before lists, as a list of one; naming nobody, it was Off.
    const single = withLegacyPatch([], {
      interceptorAgentId: typeof stored === 'string' ? stored : '',
      interceptorContextDepth: normaliseContextDepth(metadata?.interceptorContextDepth),
      interceptorReplyOnly: metadata?.interceptorReplyOnly === true,
      interceptorChecks: normaliseChecks(metadata?.interceptorChecks),
      interceptorScript: typeof script === 'string' ? script : '',
      interceptorPattern:
        typeof metadata?.interceptorPattern === 'string' ? metadata.interceptorPattern : '',
    }).map((e) => ({ ...e, id: SINGLE_ENTRY_ID }))
    return single.filter((e) => e.agentId || e.script)
  }

  /** Converts a pre-agent chat's stored snapshot into overrides. */
  private legacyOverrides(metadata: ChatMetadata, config: AiSettings): SessionOverrides {
    const overrides: SessionOverrides = {}

    if (metadata.providerId) overrides.providerId = metadata.providerId
    if (metadata.modelId) overrides.modelId = metadata.modelId
    if (metadata.permissionMode) overrides.permissionMode = metadata.permissionMode

    if (metadata.toolModes) {
      overrides.toolModes = { ...metadata.toolModes }
    } else if (metadata.allowWebSearch !== undefined) {
      // Older still: booleans per tool, from before toolModes existed.
      overrides.toolModes = migrateOldPermissions(metadata, config)
    }

    if (metadata.scopeEntries) {
      overrides.scope = [...metadata.scopeEntries]
      overrides.fullVaultAccess = metadata.fullVaultAccess ?? false
    }

    return overrides
  }

  // ── Save / Load ────────────────────────────────────────────────

  snapshot(): ChatSnapshot {
    return this.persistence.snapshotForWrite()
  }

  captureSnapshot(): ChatSnapshot {
    const config = AbeleConfig.getInstance().ai
    const overrides = this.overrides.value
    const queued = this.sending.queueToSave()
    const withdrawn = mergeQueueWithdrawals(this.sending.withdrawals.value)
    const resolved = [
      ...new Set([...(this.attention.value.resolved ?? []), ...this.attentionState.attentionAcks]),
    ]
    const hasAttention = this.displayPages
      ? Object.values(this.attention.value).some((value) => value !== undefined)
      : Object.keys(this.attention.value).length > 0

    const metadata: ChatMetadata = {
      type: 'abele-chat',
      attention:
        hasAttention || this.attentionState.attentionAcks.size
          ? {
              ...(JSON.parse(JSON.stringify(this.attention.value)) as LocalAttention),
              // An unopened archive's ledger is absent, not an empty replacement ledger.
              resolved: resolved.length || !this.displayPages ? resolved : undefined,
              errors: this.attention.value.errors?.map((e) =>
                this.attentionState.attentionAcks.has(e.id) ? { ...e, seen: true } : { ...e }
              ),
            }
          : undefined,
      treeFolderId: this.chatService.folders.membershipOf(
        this.currentChatFile.value?.path ?? this.id
      ),
      chatId: this.chatIdentity,
      commentId: this.commentId ?? undefined,
      commentLocation: this.commentId ? this.currentChatFile.value?.path : undefined,
      bindingRecovery: this.replyEdits.bindingRecovery,
      withdrawnQueue: withdrawn.length ? withdrawn : undefined,
      queuedMessages: queued.length
        ? queued.map((q) => ({ ...q, attachments: q.attachments?.slice() }))
        : undefined,
      agentId: this.agentId.value || undefined,
      openToolSections: this.toolset.initialSections.length
        ? this.toolset.initialSections
        : undefined,
      // Written whenever there is an anchor, expanded comments included: the marker in the
      // note has to keep finding this file, and `kind` is how a reopened one knows what it is.
      kind: this.anchor.value ? (this.kind === 'comment' ? 'comment' : 'chat') : undefined,
      anchor: this.anchor.value ?? undefined,
      // Absent rather than empty: a chat that changed nothing says nothing about notes.
      touched: this.touched.value.length ? [...this.touched.value] : undefined,
      comments: this.messageComments.value.length ? [...this.messageComments.value] : undefined,
      recap: this.recap.value || undefined,
      summary: this.summary.value || undefined,
      // Only what this chat actually changed. Writing the resolved values instead would freeze
      // the chat against today's agent and defeat the whole point of resolving on read.
      overrides: Object.keys(overrides).length ? { ...overrides } : undefined,
      scopeMarks:
        overrides.scope?.length || this.unsureScope.value.length
          ? markScope(overrides.scope ?? [], this.scopeMarks, this.unsureScope.value)
          : undefined,
      // Kept for chats reopened by an older build, and for the history list, which shows the
      // model a chat ran on without loading the session.
      providerId: this.activeProviderId.value || config.activeProviderId,
      modelId: this.activeModelId.value || config.activeModelId,
      created: this.chatCreated || (this.chatCreated = dayjs().format('YYYY-MM-DD')),
      title:
        this.chatTitle.value ||
        (this.displayPages?.phone
          ? this.currentChatFile.value.basename
          : this.persistence.fallbackTitle()),
      manualTitle: this.manualTitle.value || undefined,
      pendingAutomaticTurn: this.pendingToolCalls.value.length ? this.automaticTurn : undefined,
      pendingToolCalls:
        this.pendingToolCalls.value.length > 0
          ? this.pendingToolCalls.value.map((tc) => ({
              id: tc.id,
              name: tc.name,
              arguments: tc.arguments,
              permissionKey: tc.permissionKey,
              destinationKey: tc.destinationKey,
            }))
          : undefined,
      activeLeafId: this.activeLeafId || undefined,
      pendingBranchCut: this.transcript.pendingBranchCut,
      customSystemPrompt: this.customSystemPrompt.value || undefined,
      customSystemPromptNotePath: this.customSystemPromptNotePath.value || undefined,
      // Only a choice this chat made; a chat following its agent says nothing, and picks up
      // whatever the agent's list is the next time it is opened. An empty list is Off.
      ...this.interceptorMetadata(),
    }

    return {
      settledQueueIds: this.sending.settledQueueIds(),
      metadata,
      messages: this.displayPages?.phone
        ? (this.displayPages.phone.updatedWake
            ? [this.displayPages.phone.updatedWake, ...this.allChatMessages]
            : this.allChatMessages
          ).filter((m) => this.log.pageChanged(m))
        : this.allChatMessages,
      internalMessages: this.transcript.recordedHistory().map((message) => {
        if (message.role !== 'toolResult' || message.toolName !== 'manage_background_tasks')
          return message
        const tool = this.allChatMessages.find((row) => row.toolCallId === message.toolCallId)
        if (!message.backgroundOutputReference && tool?.toolParams?.action !== 'read')
          return message
        const reference = message.backgroundOutputReference ?? tool?.toolResult ?? '{}'
        return { ...message, content: [{ type: 'text', text: reference }] }
      }),
    }
  }

  /** This chat's rewind log: the vault changes its turns made, and the way back. */
  get rewind(): ChatRewind {
    if (!this.rewindLog) {
      this.rewindLog = new ChatRewind(GlobalStore.getInstance().app, {
        // The first message never goes — a repeat of it starts a second root beside it — so its
        // id names the chat for as long as the chat exists, through renames and moves.
        key: () => this.displayPages?.rootId ?? this.allChatMessages[0]?.id ?? null,
        turn: () => this.currentTurnId(),
      })
    }
    return this.rewindLog
  }

  /** The notes this chat has written to, for the recap prompt. Part of `SummarizerHost`. */
  touchedNotes(): string[] {
    return this.touched.value.map((note) => note.path)
  }

  /**
   * Whether the turn that just ended earns a recap.
   *
   * A run is never listed, and a comment lives on the margin where no card shows a sentence —
   * it pays for one when somebody expands it, and not before. Same rule as the title, for the
   * same reason: a background request nobody reads the answer to.
   */
  private wantsRecap(): boolean {
    return this.kind === 'chat' && this.wroteThisTurn
  }

  /** Writes the history summary now — for a chat listed without one. */
  async generateSummary(): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory()
    return this.summarizer.generateSummary()
  }

  /**
   * Writes the one recap a chat expanded from a comment never had.
   *
   * Fire and forget, like every other background request: the expansion has already happened
   * and must not wait on a model, nor fail because one was not reachable.
   */
  recapIfMissing(): void {
    if (!this.touched.value.length || this.recap.value) return
    const recap = this.displayPages
      ? this.ensureModelHistory().then(() => this.summarizer.generateRecap())
      : this.summarizer.generateRecap()
    recap.catch(() => {
      return
    })
  }

  /**
   * Copies `touched` and `recap` into this chat's history entry.
   *
   * Not private: the rename walk and a live check both drive it. Does nothing for a chat that
   * has written to nothing, and nothing for a comment, whose path has no entry to write into.
   */
  mirrorNoteLinks(): void {
    const path = this.currentChatFile.value?.path
    if (!path || !this.touched.value.length) return
    ChatStorage.getInstance().linkNotes(
      path,
      this.touched.value,
      this.recap.value,
      this.agentId.value
    )
  }

  /** The chat's file as it is on disk now; its parts read it only through here. */
  readChatFile(file: TFile): Promise<string> {
    return GlobalStore.getInstance().app.vault.read(file)
  }

  /** Adopt into the reserved empty session without resetting any draft delivered meanwhile. */
  async initializeClone(file: TFile, isCurrent: () => boolean): Promise<void> {
    const result = await ChatStorage.getInstance().loadChat(file)
    if (
      !isCurrent() ||
      !this.preparingClone.value ||
      this.currentChatFile.value ||
      this.allChatMessages.length
    )
      throw new UiError(uiMessage('streamBError.93215f7df9'))
    await this.restoreLoadedChat(file, result, { readOnly: true })
  }

  async load(
    file: TFile,
    prepared?: Awaited<ReturnType<ChatStorage['prepareDiscussion']>>,
    recent?: OpenChatPages | null,
    interactive = true
  ): Promise<void> {
    markHealthAction('open-chat')
    this.attentionState.restoringAttention = true
    try {
      await this.reset()
      if (this.destroyed) return
      const pages = file.stat
        ? recent?.revision === `${file.stat.mtime}:${file.stat.size}`
          ? recent
          : prepared
            ? null
            : await ChatStorage.getInstance().recentPages(file, interactive)
        : null
      const result = pages?.snapshot ?? (await ChatStorage.getInstance().loadChat(file, prepared))
      // Cached pages carry no write authority; full loads still pass through storage preparation.
      await this.restoreLoadedChat(file, result, { pages })
      if (this.destroyed) return
      await CommentService.getInstance().inheritNodeScope(this)
    } finally {
      this.attentionState.restoringAttention = false
    }
  }

  async restoreLoadedChat(
    file: TFile,
    result: ParsedChat,
    options: {
      keepLeaf?: string | null
      readOnly?: boolean
      pages?: OpenChatPages | null
      fallbackKind?: SessionKind
    } = {}
  ): Promise<void> {
    if (this.destroyed) return
    this.persistence.conflict = null
    this.transcript.displayPages = options.pages ?? null
    this.transcript.displayRevision = options.pages?.revision ?? ''
    this.archivedMessageCount.value = options.pages?.remaining ?? 0
    this.transcript.savedPrivateCount = result.internalMessages?.length ?? 0
    const earlier = options.pages?.phone?.earlier ?? []
    const letters = this.transcript.restorePageLetters(
      [...earlier, ...result.messages],
      result.internalMessages || []
    )
    this.allChatMessages = letters.messages
      .slice(earlier.length)
      .map((m) => (m.id ? m : { ...m, id: nanoid() }))
    this.allInternalMessages = letters.history
    // Normal opens repair the main file before adopting it; reconciliation accepts only an
    // intact main-file snapshot. An older format needs a rewrite on save to migrate to a log.
    await this.log.adoptCooperatively(result)
    if (this.destroyed) return
    this.currentChatFile.value = file
    this.persistence.watchFile(result)
    this.chatService.folders.noteFile(file, result.metadata?.treeFolderId)
    if (result.metadata && deferChat(file))
      void ChatStorage.getInstance()
        .refreshEntry(file, result.metadata)
        .catch((error) => console.debug('[Abele] Could not update opened chat history', error))
    this.chatTitle.value = result.metadata?.title || ''
    this.manualTitle.value = result.metadata?.manualTitle === true
    this.chatCreated = result.metadata?.created || ''
    this.chatIdentity = result.metadata?.chatId
    this.wakes.delegationWakeStopped = false
    this.commentIdentity = result.metadata?.commentId
    this.replyEdits.bindingRecovery = result.metadata?.bindingRecovery
    this.replyEdits.bindingWriteBlocked = false
    const evidence = result.metadata?.attention ?? {}
    this.attentionState.committedAttention = evidence
    // Saved failures use the same retry block as an in-memory failure, not a second card.
    const lastFailure = evidence.errors?.at(-1)
    this.error.value =
      lastFailure && (!evidence.run || evidence.run.at <= lastFailure.at) ? lastFailure.text : null
    this.attention.value = {
      ...evidence,
      run:
        evidence.run?.status === 'running'
          ? { ...evidence.run, status: 'interrupted' }
          : evidence.run,
      ...(evidence.tools
        ? {
            tools: Object.fromEntries(
              Object.entries(evidence.tools).map(([id, status]) => [
                id,
                status === 'executing' ? 'interrupted' : status,
              ])
            ),
          }
        : {}),
      question:
        evidence.question?.status === 'waiting'
          ? { ...evidence.question, status: 'interrupted' }
          : evidence.question,
    }
    // Before `restoreAgentBinding`, which rebuilds the scope: the anchor has to be in place
    // by then or the note is left out until the next agent change.
    this.kindRef.value = result.metadata?.kind ?? options.fallbackKind ?? this.kindRef.value
    this.anchor.value = result.metadata?.anchor ?? null
    this.setAccessFolder(
      this.chatService.folders.membershipOf(this.chatService.folderLocation(this))
    )
    this.touched.value = result.metadata?.touched ?? []
    this.messageComments.value = result.metadata?.comments ?? []
    this.recap.value = result.metadata?.recap ?? ''
    this.summary.value = result.metadata?.summary ?? ''
    // A reload stops the old turn. Keep its queue visible for explicit editing/resending,
    // rather than starting a model request merely because the chat was opened.
    this.sending.restoreQueue(result.metadata)

    // Migrate old flat format → tree format once
    const needsMigration =
      !this.displayPages &&
      this.allChatMessages.length > 1 &&
      !this.allChatMessages.some((m) => m.parentId)
    if (needsMigration) {
      backfillParentIds(this.allChatMessages)
      this.log.nameRows(this.transcript.recordedHistory(), this.transcript.rowNames)
      backfillChatMessageIds(this.allChatMessages, this.allInternalMessages)
    }

    // After `adopt`, so the repaired links differ from what the file holds and are written back.
    if (!this.displayPages && reattachOrphans(this.allChatMessages)) {
      console.warn(`[Abele] ${file.path}: reconnected messages cut off by a damaged record`)
    }

    // The newest message it names may be the one a crash lost.
    const leaf = options.keepLeaf ?? result.metadata?.activeLeafId
    this.activeLeafId =
      (leaf && this.allChatMessages.some((m) => m.id === leaf) ? leaf : null) ||
      findDefaultLeaf(this.allChatMessages)?.id ||
      null
    this.transcript.pendingBranchCut =
      result.metadata?.pendingBranchCut === this.activeLeafId
        ? result.metadata.pendingBranchCut
        : undefined
    this.updateVisibleMessages()
    void this.rewind.load()

    // Counting the loaded path does not need to create a reactive proxy for every old row.
    this.transcript.userMessageCount =
      options.pages?.phone?.userCount ??
      toRaw(this.messages.value).filter((m) => m.role === 'user').length

    const permissionsMigrated = this.restoreAgentBinding(result.metadata)
    this.toolset.initialSections = Array.isArray(result.metadata?.openToolSections)
      ? result.metadata.openToolSections.filter((id): id is string => typeof id === 'string')
      : sectionsOfLegacyGroups(result.metadata?.revealedToolGroups)

    this.customSystemPrompt.value = result.metadata?.customSystemPrompt || ''
    this.customSystemPromptNotePath.value = result.metadata?.customSystemPromptNotePath || ''
    this.restoreInterceptor(result.metadata)

    // Older pending turns lack provenance. Keep their remembered keys behind Ask.
    this.automaticTurn = result.metadata?.pendingToolCalls?.length
      ? (result.metadata.pendingAutomaticTurn ?? true)
      : false
    // Restore pending tool calls
    if (result.metadata?.pendingToolCalls?.length) {
      const settled = settledAttention(this.attention.value)
      this.pendingToolCalls.value = result.metadata.pendingToolCalls
        .filter(
          (tc) => !this.allChatMessages.some((m) => m.toolCallId === tc.id && m.chatLetter?.refusal)
        )
        .filter((tc) => !settled.has(tc.id) && !this.attention.value.tools?.[tc.id])
        .map((tc) => ({
          type: 'toolCall' as const,
          id: tc.id,
          name: tc.name,
          arguments: tc.arguments,
          permissionKey: tc.permissionKey,
          destinationKey: tc.destinationKey,
        }))
    }

    if (this.displayPages?.phone) {
      // Access that followed a rename is not in the file yet, and has to differ to be written.
      const { overrides, ...baseline } = this.snapshot().metadata
      this.log.adoptPageMetadata({
        ...baseline,
        overrides: overrides?.scope ? { ...overrides, scope: this.savedScope } : overrides,
        scopeMarks: result.metadata?.scopeMarks,
      })
    }

    // Last, after everything the file said has been restored. This writes a fresh snapshot, so
    // anything not yet put back is written out as absent: run earlier it filed the chat under
    // the default agent, dropped the overrides it was saved with, and forgot the tool call it
    // was waiting on approval for.
    // A selection return may migrate in memory, but must leave files and safety copies alone.
    // The writer's adopted snapshot retains the difference for the next ordinary save.
    if (
      !options.readOnly &&
      (needsMigration || permissionsMigrated) &&
      !ChatStorage.getInstance().deferInventory(file)
    ) {
      await this.save()
    }
  }

  // ── Branching ──────────────────────────────────────────────────

  /**
   * Says why a branch, repeat or retry did nothing, rather than doing nothing quietly.
   *
   * A press that changes nothing and says nothing reads as broken; while the agent is
   * answering, running a tool or waiting on an approval, the tree is not to be moved under it.
   */
  private busyFor(action: string, movesBranch = false): boolean {
    const busy =
      this.preparingClone.value ||
      // A summary being written belongs to the branch it was started on. Copying the chat
      // does not move it, so a copy is still allowed.
      (movesBranch && (this.isCompacting.value || this.turn.startingTurns.value > 0)) ||
      this.isStreaming.value ||
      this.isExecutingTool.value ||
      this.pendingToolCalls.value.length > 0
    if (busy) new Notice(t('streamB.theChatIsBusyStopItOr.62cfb3', { v0: String(action) }))
    return busy
  }

  canCloneFromMessage(messageId: string): boolean {
    if (this.kind === 'run' || this.busyFor('create a new chat')) return false
    return this.messages.value.some((message) => message.id === messageId)
  }

  /** Snapshot only: no source save, branch move, model request or tool execution. */
  cloneSnapshot(messageId: string): ChatSnapshot | null {
    // The async clone coordinator loads the source before taking this synchronous snapshot.
    if (this.displayPages) throw new Error('Chat archive must be loaded before cloning')
    if (!this.canCloneFromMessage(messageId)) return null
    return cloneChatPath(this.snapshot(), messageId)
  }

  /**
   * The whole history, for a press that moves the conversation. False when it cannot be had now:
   * the chat says why and stays as it is, and the press can be made again.
   */
  async readWholeHistory(): Promise<boolean> {
    const { generation } = this
    try {
      if (this.displayPages) await this.ensureCompleteHistory()
    } catch (error) {
      console.error('[Abele] The whole history of a chat could not be read', error)
      // Said no to reading a long chat on a phone: that needs no answer.
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        new Notice(presentUiError(error))
      return false
    }
    return !this.destroyed && generation === this.generation
  }

  /** null starts a sibling of the first message, with no conversation prefix. */
  createBranch(messageId: string | null): void {
    if (this.displayPages) {
      void this.readWholeHistory().then((read) => read && this.createBranch(messageId))
      return
    }
    if (
      this.isDestroyed ||
      this.kind === 'run' ||
      this.preparingClone.value ||
      this.branchSwitchBlocked
    ) {
      new Notice(t('streamB.theChatIsBusyStopItOr.19c674'))
      return
    }
    const target = this.allChatMessages.find((message) => message.id === messageId)
    if (messageId !== null && (!target || target.draft)) return
    const bundled =
      target?.role === 'assistant' &&
      this.allInternalMessages.some(
        (message) =>
          message.role === 'assistant' &&
          message.chatMessageId === target.id &&
          Array.isArray(message.content) &&
          message.content.some((part) => part.type === 'toolCall')
      )
    const cut = target?.role === 'tool-call' || bundled ? target.id : undefined
    if (
      target?.role === 'tool-call' &&
      (target.toolStatus === 'pending' || target.toolResult === undefined)
    ) {
      new Notice(t('streamB.waitForTheCallToReturnBefore.01692d'))
      return
    }
    if (cut) {
      try {
        projectBranchCuts(
          getPathToLeaf(this.allChatMessages, messageId),
          this.allInternalMessages,
          cut
        )
      } catch (error) {
        new Notice(
          error instanceof Error
            ? error.message
            : t('streamB.thisCallHasNoVerifiedContextBoundary.4a5c1b')
        )
        return
      }
    }
    this.branchSelectionRevision++
    this.persistence.metadataIntent.noteBranch()
    this.activeLeafId = messageId
    this.transcript.pendingBranchCut = cut
    this.results.settle()
    this.updateVisibleMessages()
    this.markDirty()
  }

  repeatMessage(messageId: string): void {
    if (this.displayPages) {
      void this.readWholeHistory().then((read) => read && this.repeatMessage(messageId))
      return
    }
    if (this.busyFor('repeat', true)) return

    const msg = this.allChatMessages.find((m) => m.id === messageId)
    if (!msg || msg.role !== 'user') return

    // Dismiss any pending tool approvals
    this.pendingToolCalls.value = []

    this.branchSelectionRevision++
    this.activeLeafId = msg.parentId || null
    this.transcript.pendingBranchCut = msg.branchCutAfter
    this.results.settle()
    this.updateVisibleMessages()

    this.sendMessage(msg.content, msg.attachments, undefined, msg.replyTo)
  }

  async retryFromMessage(messageId: string): Promise<void> {
    if (this.displayPages) await this.ensureCompleteHistory()
    if (this.busyFor('retry', true)) return

    const msg = this.allChatMessages.find((m) => m.id === messageId)
    if (!msg) return

    // For tool-call messages: walk up to find the assistant message that generated the tool calls,
    // then find the user message before it and repeat from there.
    // For assistant messages: find the user message before it and repeat.
    let current: ChatMessage | undefined = msg
    while (current && current.role !== 'user') {
      current = current.parentId
        ? this.allChatMessages.find((m) => m.id === current.parentId)
        : undefined
    }

    if (current) {
      this.repeatMessage(current.id)
    }
  }

  /** The exact path end, including an unsent continuation at an interior message. */
  get branchLeafId(): string | null {
    return this.activeLeafId
  }

  /** Unlike appended replies, an explicit path choice retires a return bookmark's growth. */
  get branchSelectionVersion(): number {
    return this.branchSelectionRevision
  }

  get branchSwitchBlocked(): boolean {
    return (
      // A sent message whose files are still being read starts its turn from where the chat is.
      this.turn.startingTurns.value > 0 ||
      this.turn.activeAgentTurns.value > 0 ||
      this.isMidTurn ||
      this.isExecutingTool.value ||
      this.retrying.value !== null ||
      this.interceptor.streaming.value ||
      this.moving.value
    )
  }

  switchBranch(messageId: string, followContinuation = true): boolean {
    if (this.displayPages) {
      void this.readWholeHistory().then(
        (read) => read && this.switchBranch(messageId, followContinuation)
      )
      return false
    }
    if (this.isDestroyed || this.branchSwitchBlocked) return false
    const byId = new Map(this.allChatMessages.map((message) => [message.id, message]))
    const target = byId.get(messageId)
    if (!target) return false
    // Never walk a malformed cycle into findDeepestLeaf or the path renderer.
    const seen = new Set<string>()
    let current: ChatMessage | undefined = target
    while (current) {
      if (seen.has(current.id)) return false
      seen.add(current.id)
      if (current.parentId && !byId.has(current.parentId)) return false
      current = current.parentId ? byId.get(current.parentId) : undefined
    }
    const leaf = followContinuation ? findDeepestLeaf(this.allChatMessages, messageId) : target
    this.branchSelectionRevision++
    this.persistence.metadataIntent.noteBranch()
    this.activeLeafId = leaf.id
    this.transcript.pendingBranchCut = undefined
    this.results.settle()
    this.updateVisibleMessages()
    this.markDirty()
    return true
  }

  // ── Delegate support ──────────────────────────────────────────

  attachChatLetter(toolCallId: string, letter: ChatLetter): void {
    this.updateChatMessage(
      (m) => m.toolCallId === toolCallId && m.role === 'tool-call',
      (m) => ({ ...m, chatLetter: letter })
    )
    this.markDirty()
  }

  /** Capabilities the owner must see before sending to a more powerful conversation. */
  letterAuthority(args?: Record<string, unknown>): string[] {
    if (typeof args?.chat_id !== 'string') return []
    const service = this.chatService
    if (service.getNodeSession(args.chat_id)) return ['node']
    const target = service.getSession(args.chat_id)
    if (!target) return []
    const rank = { 'confirm-all': 0, 'allow-edit': 1, 'allow-all': 2 }
    const result: string[] = []
    if (rank[target.permissionMode.value] > rank[this.permissionMode.value])
      result.push(target.permissionMode.value)
    const names = new Set([
      ...Object.keys(target.toolModes.value),
      ...NODE_AGENT_TOOL_NAMES,
      ...NODE_ACTION_TOOLS,
    ])
    // Follows from the scripts, which are compared themselves.
    names.delete(ANSWER_FORM_TOOL)
    for (const name of names) {
      if (target.getToolMode(name) === 'auto' && this.getToolMode(name) !== 'auto')
        result.push(name)
    }
    return result
  }

  updateDelegateProgress(status: string): void {
    this.updateChatMessage(
      (m) => m.role === 'tool-call' && m.toolName === 'delegate' && m.toolStatus === 'approved',
      (m) => ({
        ...m,
        toolResult: `Processing: ${status}`,
      })
    )
  }

  /**
   * Records where a delegated run's transcript lives, on the tool call that started it.
   *
   * Only a pointer: a few dozen bytes, so the parent chat's write cost is unchanged no matter
   * how much conversation the sub-agents produce.
   *
   * The run's tool wrapper records successful writes on the root chat as they happen;
   * this pointer only locates the transcript.
   */
  attachSubAgentRun(toolCallId: string, run: SubAgentRunRef): void {
    this.updateChatMessage(
      (m) => m.toolCallId === toolCallId,
      (m) => ({ ...m, subAgentRun: run })
    )
    this.markDirty()
  }

  /** Every run this chat started, so they can be cleaned up with it. */
  subAgentRunIds(): string[] {
    return this.allChatMessages
      .map((m) => m.subAgentRun?.runId)
      .filter((id): id is string => Boolean(id))
  }

  // ── Interceptor ────────────────────────────────────────────────

  /** This chat's own interceptors as it saves them, the single fields mirroring the first. */
  private interceptorMetadata(): Partial<ChatMetadata> {
    const own = this.interceptor.override.value
    if (!own) return {}
    const single = legacyFields(own)
    return {
      interceptors: copyEntries(own),
      interceptorAgentId: single.interceptorAgentId,
      interceptorContextDepth: single.interceptorContextDepth,
      interceptorReplyOnly: single.interceptorReplyOnly,
      // Absent means messages, what every chat checked before answers could be.
      interceptorChecks:
        single.interceptorChecks !== 'message' ? single.interceptorChecks : undefined,
      interceptorScript: single.interceptorScript || undefined,
      interceptorPattern: single.interceptorPattern || undefined,
    }
  }

  abortInterceptor(): void {
    this.interceptor.abort()
  }

  async retryInterceptor(messageId?: string): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory()
    if (messageId && this.interceptor.replyReviews.value[messageId]) {
      await this.interceptor.reviewReply(messageId)
      return
    }
    // A message stopped by a failure: that interceptor again, and the ones after it.
    const draft = messageId ? this.findMessage(messageId) : this.getDraftMessage()
    if (draft && (await retryHeld(this.sending.scriptSendHost(), draft.id))) return
    await this.interceptor.retry()
  }

  async sendInterceptorMessage(draftMsgId: string, content: string): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory()
    await this.interceptor.sendMessage(draftMsgId, content)
  }

  /** Looks up a message anywhere in the tree, not only on the visible branch. */
  findMessage(id: string): ChatMessage | undefined {
    return this.allChatMessages.find((m) => m.id === id)
  }

  updateDraftContent(
    draftMsgId: string,
    content: string,
    replyTo?: ChatReplyTo[],
    added: string[] = []
  ): void {
    this.updateChatMessage(
      (m) => m.id === draftMsgId && !!m.draft,
      (m) => {
        const { replyTo: _old, ...rest } = m
        const attachments = [...new Set([...(m.attachments ?? []), ...added])]
        return {
          ...rest,
          content,
          ...(attachments.length ? { attachments } : {}),
          ...(replyTo?.length ? { replyTo } : {}),
        }
      }
    )
  }

  async confirmDraft(draftMsgId: string): Promise<void> {
    if (this.displayPages) await this.ensureModelHistory()
    // A script still deciding about it: the person's send waits for, not over, its answer.
    if (
      this.turn.startingTurns.value ||
      this.isStreaming.value ||
      this.isCompacting.value ||
      this.interceptor.working.value
    )
      return

    const draftMsg = this.allChatMessages.find((m) => m.id === draftMsgId)
    if (!draftMsg || !draftMsg.draft) return
    if (this.interceptor.streaming.value) return

    // Held by an interceptor's say, it goes on with the next one; stopped by a failure, it is
    // sent as it is. Either way the interceptors' side conversation folds away once it is sent.
    await sendHeld(this.sending.scriptSendHost(), draftMsgId)
  }

  getDraftMessage(): ChatMessage | null {
    return this.messages.value.find((m) => m.draft) || null
  }

  // ── Background tasks ──────────────────────────────────────────

  private getBackgroundSignal(): AbortSignal {
    if (!this.backgroundAbort) this.backgroundAbort = new AbortController()
    return this.backgroundAbort.signal
  }

  abortBackground(): void {
    this.backgroundAbort?.abort()
    this.backgroundAbort = null
  }

  // ── Other ─────────────────────────────────────────────────────

  getDebugData(): Record<string, unknown> {
    const tools = this.getTools().map((translationItem) => ({
      name: translationItem.name,
      description: translationItem.description,
      parameters: translationItem.parameters,
    }))
    return {
      systemPrompt: this.chatService.getSystemPrompt(this),
      tools,
      internalMessages: this.allInternalMessages,
      pendingToolCalls: this.pendingToolCalls.value.length
        ? this.pendingToolCalls.value
        : undefined,
    }
  }

  /** Stop new saves and let an already-started write finish before deletion checks the file. */
  async destroyForDeletion(): Promise<void> {
    const writing = this.persistence.writing
    this.destroy('discard')
    // The owning flush reports any write failure.
    await writing?.catch(() => {})
  }

  destroy(pendingSave: 'keep' | 'discard' = 'keep'): void {
    // Twice is ordinary now: a comment being read in the sidebar is in `CommentService`'s map
    // and in `ChatService`'s, and at unload both dispose of what they hold. Everything below
    // is idempotent on its own, but `abort()` on a session already torn down is a second
    // abort signal raised over listeners that have gone.
    if (this.destroyed) return
    if (this.kind !== 'run') AgentsService.getInstance().untrack(this)
    const keep = this.kind !== 'run' && pendingSave === 'keep'
    if (keep) this.persistence.keepForClosing()
    this.sending.leaveQueue()
    this.destroyed = true
    this.hostRunLifetime.abort()
    this.draft.value.imports?.retire()
    this.draft.value = { text: '', attachments: [] }
    this.conversationVersion.value++
    if (this.persistence.persistTimer !== null) {
      window.clearTimeout(this.persistence.persistTimer)
      this.persistence.persistTimer = null
    }
    this.persistence.clearSaveRetry()
    this.abandonForms('chat-closed')
    this.persistence.unwatchFile()
    this.abort()
    this.abortBackground()
    this.transcript.displayPages = null
    this.archivedMessageCount.value = 0
    this.allInternalMessages = []
    this.allChatMessages = []
    this.activeLeafId = null
    this.transcript.pendingBranchCut = undefined
    this.messages.value = []
    this.allMessages.value = []
    this.transcript.navigationIndex.value = null
    this.transcript.hostRunRevision.value = 0
    this.pendingToolCalls.value = []
    this.currentChatFile.value = null
    this.effects.stop()
    this.untrackScope()
    this.scopeResolver.destroy()
    if (keep) this.persistence.finishClosing()
  }

  // The rest answers for the parts above under the names the chat has always had: its callers and
  // the parts themselves reach one another through these, never around them.

  // ── The conversation itself (ChatTranscript) ──

  get allInternalMessages(): Message[] {
    return this.transcript.allInternalMessages
  }
  set allInternalMessages(value: Message[]) {
    this.transcript.allInternalMessages = value
  }
  get allChatMessages(): ChatMessage[] {
    return this.transcript.allChatMessages
  }
  set allChatMessages(value: ChatMessage[]) {
    this.transcript.allChatMessages = value
  }
  get displayPages(): OpenChatPages | null {
    return this.transcript.displayPages
  }
  get activeLeafId(): string | null {
    return this.transcript.activeLeafId
  }
  set activeLeafId(value: string | null) {
    this.transcript.activeLeafId = value
  }
  get userMessageCount(): number {
    return this.transcript.userMessageCount
  }
  loadOlderPage(interactive = true): Promise<number> {
    return this.transcript.loadOlderPage(interactive)
  }
  prepareHistorySearch(): Promise<void> {
    return this.transcript.prepareHistorySearch()
  }
  async ensureModelHistory(interactive = true): Promise<void> {
    if (!this.displayPages?.phone) return this.ensureCompleteHistory()
    return this.transcript.ensurePhoneModelHistory(interactive)
  }
  ensureCompleteHistory(): Promise<void> {
    return this.transcript.ensureCompleteHistory()
  }
  appendChatMessage(msg: ChatMessage): void {
    return this.transcript.appendChatMessage(msg)
  }
  rememberInternal(...messages: Message[]): void {
    return this.transcript.rememberInternal(...messages)
  }
  updateVisibleMessages(): void {
    return this.transcript.updateVisibleMessages()
  }
  updateChatMessage(
    predicate: (m: ChatMessage) => boolean,
    updater: (m: ChatMessage) => ChatMessage
  ): void {
    return this.transcript.updateChatMessage(predicate, updater)
  }
  summaryMessages(): ChatMessage[] {
    return this.transcript.summaryMessages()
  }
  getMessagesForModel(): Message[] {
    return this.transcript.getMessagesForModel()
  }
  currentTurnId(): string | null {
    return this.transcript.currentTurnId()
  }

  // ── Saving and reconciling (ChatPersistence) ──

  get log(): ChatLogWriter {
    return this.persistence.log
  }
  set log(value: ChatLogWriter) {
    this.persistence.log = value
  }
  get dirty(): boolean {
    return this.persistence.dirty
  }
  set dirty(value: boolean) {
    this.persistence.dirty = value
  }
  get persistFailed(): boolean {
    return this.persistence.persistFailed
  }
  markDirty(): void {
    return this.persistence.markDirty()
  }
  flush(waitForStoppedTurn = true): Promise<void> {
    return this.persistence.flush(waitForStoppedTurn)
  }
  get canRenameChat(): boolean {
    return this.persistence.canRenameChat
  }
  get titleForRename(): string {
    return this.persistence.titleForRename
  }
  renameChat(title: string, signal?: AbortSignal): Promise<void> {
    return this.persistence.renameChat(title, signal)
  }
  get automaticTitleBase(): string {
    return this.chatTitle.value || this.log.committedMetadata()?.title || ''
  }
  applyAutomaticTitle(title: string, previous = this.automaticTitleBase): Promise<void> {
    return this.persistence.applyAutomaticTitle(title, previous)
  }
  save(): Promise<void> {
    return this.persistence.save()
  }
  saveForRelease(): Promise<void> {
    return this.persistence.saveForRelease()
  }
  saveCopy(): Promise<string> {
    return this.persistence.saveCopy()
  }
  get losesUnsaved(): boolean {
    return this.persistence.losesUnsaved
  }
  reconcileFailedExpansion(): Promise<{ metadata: ChatMetadata; unchanged: boolean }> {
    return this.persistence.reconcileFailedExpansion()
  }
  createInDirectory(directory: string): Promise<void> {
    return this.persistence.createInDirectory(directory)
  }
  writeNow(): Promise<void> {
    return this.persistence.writeNow()
  }
  reconcileForSelectionReturn(isCurrent = () => true): Promise<void> {
    return this.persistence.reconcileForSelectionReturn(isCurrent)
  }
  reconcileDiscussionIdentity(metadata: ChatMetadata): Promise<void> {
    return this.persistence.reconcileDiscussionIdentity(metadata)
  }

  // ── Attention and questions (ChatAttentionState) ──

  get committedAttention(): LocalAttention {
    return this.attentionState.committedAttention
  }
  applyAttentionTruth(metadata: ChatMetadata, reconcileRequests = true): void {
    return this.attentionState.applyAttentionTruth(metadata, reconcileRequests)
  }
  recordAttentionError(text: string): void {
    return this.attentionState.recordAttentionError(text)
  }
  markFailuresSeen(indexedIds: string[] = []): Promise<void> {
    return this.attentionState.markFailuresSeen(indexedIds)
  }
  markAttentionSeen(id: string): Promise<void> {
    return this.attentionState.markAttentionSeen(id)
  }
  askQuestions(questions: { question: string; options: string[] }[]): Promise<string[] | null> {
    return this.attentionState.askQuestions(questions)
  }
  answerCurrentQuestion(answer: string): void {
    return this.attentionState.answerCurrentQuestion(answer)
  }
  abortQuestions(): void {
    return this.attentionState.abortQuestions()
  }

  // ── Edits to saved replies (ChatReplyEdits) ──

  changeReply(id: string, change: (message: ChatMessage) => ChatMessage): Promise<void> {
    return this.replyEdits.changeReply(id, change)
  }
  ensureSelectionRevision(id: string, ports: RevisionPorts): Promise<ChatRevision> {
    return this.replyEdits.ensureSelectionRevision(id, ports)
  }
  ensureChatAnchor(snapshot: ChatSelectionSnapshot, nextId = nanoid): Promise<ChatAnchor> {
    return this.replyEdits.ensureChatAnchor(snapshot, nextId)
  }
  getAnchor(chatId: string, anchorId: string): Promise<ChatAnchor | undefined> {
    return this.replyEdits.getAnchor(chatId, anchorId)
  }
  getRevision(reference: RevisionReference): Promise<ChatRevision | undefined> {
    return this.replyEdits.getRevision(reference)
  }
  bindingState(): BindingState {
    return this.replyEdits.bindingState()
  }
  changeBindings<T>(change: (state: BindingState) => Promise<BindingStateChange<T>>): Promise<T> {
    return this.replyEdits.changeBindings(change)
  }
  inspectBindingWrite(operationId: string): Promise<boolean> {
    return this.replyEdits.inspectBindingWrite(operationId)
  }
  ensureDelegationParentId(): Promise<string> {
    return this.replyEdits.ensureDelegationParentId()
  }
  async ensureHostChatId(): Promise<string> {
    const file = this.currentChatFile.value
    const generation = this.generation
    if (!file || this.kind === 'run') throw new UiError(uiMessage('streamBError.c93dfca065'))
    const id = await this.replyEdits.ensureDelegationParentId()
    if (
      this.destroyed ||
      this.generation !== generation ||
      this.currentChatFile.value !== file ||
      this.chatIdentity !== id
    ) {
      throw new UiError(uiMessage('streamBError.132388cd4d'))
    }
    return id
  }
  highlightReply(
    id: string,
    quote: string,
    start: number,
    color: HighlightColor = 'yellow'
  ): Promise<void> {
    return this.replyEdits.highlightReply(id, quote, start, color)
  }
  recolorReplyHighlight(id: string, highlight: string, color: HighlightColor): Promise<void> {
    return this.replyEdits.recolorReplyHighlight(id, highlight, color)
  }
  removeReplyHighlight(id: string, highlight: string): Promise<void> {
    return this.replyEdits.removeReplyHighlight(id, highlight)
  }
  undoReplyRevision(id: string): Promise<void> {
    return this.replyEdits.undoReplyRevision(id)
  }
  followReplyProposalRenames(renames: readonly PathRename[]): boolean {
    return this.replyEdits.followReplyProposalRenames(renames)
  }
  decideReplyProposal(id: string, accept: boolean): Promise<void> {
    return this.replyEdits.decideReplyProposal(id, accept)
  }

  // ── Tools (ChatToolset) ──

  openToolSections(): string[] {
    return this.toolset.openToolSections()
  }
  inheritToolSections(ids: readonly string[]): void {
    const before = this.toolset.initialSections
    this.toolset.inheritToolSections(ids)
    const after = this.toolset.initialSections
    this.persistence.metadataIntent.noteSetting(
      'openToolSections',
      before.length ? before : undefined,
      after.length ? after : undefined
    )
  }
  hiddenTool(name: string): AgentTool | undefined {
    return this.toolset.hiddenTool(name)
  }
  missingToolHint(name: string): string | undefined {
    return this.toolset.missingToolHint(name)
  }
  getTools(): AgentTool[] {
    return this.toolset.getTools()
  }
  wrapToolsForSession(tools: AgentTool[]): AgentTool[] {
    return this.toolset.wrapToolsForSession(tools)
  }

  // ── Automatic turns and letters (ChatWakes) ──

  get automaticTurn(): boolean {
    return this.wakes.automaticTurn
  }
  set automaticTurn(value: boolean) {
    this.wakes.automaticTurn = value
  }
  wakeDelegationResult(id: string, notice?: string): boolean {
    return this.wakes.wakeDelegationResult(id, notice)
  }
  admitAutomaticWake<T>(
    deliver: (wake: DelegationWakeFence) => T | Promise<T>
  ): Promise<T | false | undefined> {
    return this.wakes.admitAutomaticWake(deliver)
  }
  resumeBackgroundTaskTurns(): void {
    return this.wakes.resumeBackgroundTaskTurns()
  }
  hasBackgroundRequestUrl(call: string, url: string): boolean {
    return this.wakes.hasBackgroundRequestUrl(call, url)
  }
  get hasListenerData(): boolean {
    return this.wakes.hasListenerData
  }
  get isAutomaticTurn(): boolean {
    return this.wakes.isAutomaticTurn
  }
  wakeForFileTriggers(
    changes: FileChange[],
    batch?: FileWakeBatch
  ): Promise<FileChange[] | false | undefined> {
    return this.wakes.wakeForFileTriggers(changes, batch)
  }
  pendingListenerMarker(): string | undefined {
    return this.wakes.pendingListenerMarker()
  }
  completeListenerTurn(taskWakeId: string): Promise<void> {
    return this.wakes.completeListenerTurn(taskWakeId)
  }
  receiveChatLetterReply(
    content: string,
    from: LetterChat,
    version: number,
    shown?: string
  ): Promise<void> {
    return this.wakes.receiveChatLetterReply(content, from, version, shown)
  }
  get canSendChatLetter(): boolean {
    return this.wakes.canSendChatLetter
  }
  receiveChatLetter(
    content: string,
    from: LetterChat,
    signal?: AbortSignal,
    causalChain?: readonly string[]
  ): Promise<string> {
    return this.wakes.receiveChatLetter(content, from, signal, causalChain)
  }

  // ── Tool approvals (ChatApprovals) ──

  refusalReason(toolName: string, args?: Record<string, unknown>): string {
    return this.approvals.refusalReason(toolName, args)
  }
  needsApproval(toolName: string, args?: Record<string, unknown>, permissionKey?: string): boolean {
    return this.approvals.needsApproval(toolName, args, permissionKey)
  }
  processAllPendingToolCalls(approved?: ApprovedCall): Promise<void> {
    return this.approvals.processAllPendingToolCalls(approved)
  }
  ensurePendingToolCallMessage(
    tc: ToolCallContent,
    status: 'pending' | 'approved' = 'pending'
  ): void {
    return this.approvals.ensurePendingToolCallMessage(tc, status)
  }
  executeCurrentPendingTool(
    tc: ToolCallContent,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    approved = false,
    downloadKeyConsent?: ToolContext['downloadKeyConsent'],
    listenerRevision?: string,
    listenerPath?: string
  ): Promise<void> {
    return this.approvals.executeCurrentPendingTool(
      tc,
      args,
      signal,
      approved,
      downloadKeyConsent,
      listenerRevision,
      listenerPath
    )
  }
  approveToolCall(
    modifiedArgs?: Record<string, unknown>,
    alwaysAllow = false,
    expectedCallId?: string,
    downloadKeyConsent?: ToolContext['downloadKeyConsent']
  ): Promise<void> {
    return this.approvals.approveToolCall(
      modifiedArgs,
      alwaysAllow,
      expectedCallId,
      downloadKeyConsent
    )
  }
  stopFromApproval(expectedCallId?: string): Promise<void> {
    return this.approvals.stopFromApproval(expectedCallId)
  }
  rejectToolCall(reason?: string): Promise<void> {
    return this.approvals.rejectToolCall(reason)
  }
  policyFor(
    id: string,
    name: string,
    args: Record<string, unknown> | undefined,
    permissionKey?: string,
    destinationKey?: string
  ): Promise<PolicyDecision> {
    return this.approvals.policyFor(id, name, args, permissionKey, destinationKey)
  }

  // ── The running turn (ChatTurn) ──

  get turnAborted(): boolean {
    return this.turn.turnAborted
  }
  set turnAborted(value: boolean) {
    this.turn.turnAborted = value
  }
  retryCompaction(failure: string, attempt: number, signal: AbortSignal): Promise<boolean> {
    return this.turn.retryCompaction(failure, attempt, signal)
  }
  handleAgentEvent(event: AgentEvent): void {
    return this.turn.handleAgentEvent(event)
  }
  runAgentLoop(unattended = false, onFirstAssistantTurn?: () => Promise<void>): Promise<void> {
    return this.turn.runAgentLoop(unattended, onFirstAssistantTurn)
  }
  cancelAutoRetry(): void {
    return this.turn.cancelAutoRetry()
  }
  runAgentLoopOnce(
    unattended: boolean,
    onFirstAssistantTurn: (() => Promise<void>) | undefined,
    started: () => void
  ): Promise<void> {
    return this.turn.runAgentLoopOnce(unattended, onFirstAssistantTurn, started)
  }
  holdTurnStart(): () => void {
    return this.turn.holdTurnStart()
  }

  // ── Sending and the queue (ChatSending) ──

  sendMessage(
    content: string,
    attachments?: string[],
    delegationWake?: DelegationWakeFence,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    causalChain?: readonly string[],
    queuedId?: string
  ): Promise<void> {
    if (this.kind !== 'run') markHealthAction('send')
    return this.sending.sendMessage(
      content,
      attachments,
      delegationWake,
      replyTo,
      fromChat,
      causalChain,
      queuedId
    )
  }
  sendComposerMessage(
    content: string,
    attachments: string[],
    replyTo: ChatReplyTo[] | undefined,
    accepted: () => void
  ) {
    return this.sending.sendComposerMessage(content, attachments, replyTo, accepted)
  }
  messageReaders(content: string): InterceptorEntry[] {
    return this.sending.messageReaders(content)
  }
  checkAnswer(): Promise<void> {
    return this.sending.checkAnswer()
  }
  drainQueue(): Promise<void> {
    return this.sending.drainQueue()
  }
  userMessage(
    content: string,
    attachments?: string[],
    review = true,
    replyTo?: ChatReplyTo[],
    fromChat?: LetterChat,
    automaticNotice: boolean | FileWake = false,
    deferPublication?: (bubble: ChatMessage) => void,
    queuedId?: string
  ): Promise<Message> {
    return this.sending.userMessage(
      content,
      attachments,
      review,
      replyTo,
      fromChat,
      automaticNotice,
      deferPublication,
      queuedId
    )
  }
  takeQueued(externalSignal?: AbortSignal): Promise<Message[]> {
    return this.sending.takeQueued(externalSignal)
  }
  takeQueuedMessages(): QueuedMessage[] {
    return this.sending.takeQueuedMessages()
  }
  get queueDeviceId(): string {
    return this.sending.deviceId
  }

  isLocalQueueEntry(message: QueuedMessage): boolean {
    return this.sending.isLocal(message)
  }

  get queueWithdrawals() {
    return this.sending.withdrawals.value
  }

  sendQueuedFromHere(id: string): Promise<void> {
    return this.sending.sendQueuedFromHere(id)
  }

  removeQueuedMessage(id: string): void {
    return this.sending.removeQueuedMessage(id)
  }
  runTurnFor(bubble: ChatMessage, policy?: ToolPolicy): Promise<void> {
    return this.sending.runTurnFor(bubble, policy)
  }

  /** The chat itself, for what is bound to the whole chat: tools, prompts, node scope. */
  get chat(): ChatSession {
    return this
  }
}
