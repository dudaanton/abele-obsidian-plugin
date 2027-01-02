import type { UnconfirmedAddress } from '@/secrets/unconfirmedAddress'
import type { FileWake } from '@/automations/FileTriggers'
import type { ScopeMarks } from './accessRenames'
import type { SessionMark, SessionPlanEntry } from '@/node/sessionLive'
import type { NodeAccessRefusal } from './tools/node/accessRefusal'
import { DEFAULT_REQUEST_TIMEOUT_SECONDS } from './requestTimeout'
import { DEFAULT_MEMORY_TEMPLATE } from './agents/memory'
import type { ReplyHighlight, ReplyProposal, ReplyRevision } from './replyAnnotations'
import type {
  ChatSelectionData,
  ChatDecorationOperation,
  ChatBindingRecovery,
} from './chatAnchorStore'
import type { TFile } from 'obsidian'
import type { DraftImports } from './draftImports'
import type { AgentDefinition, InterceptorEntry, SessionOverrides } from './agents/types'
import type { MapBlock } from '@/helpers/mapConfig'
import type { McpServer, McpLegacyToolMap } from './mcp/types'
import type { StartupScript } from '@/scripting/types'

/**
 * What is typed into the chat but not sent yet.
 *
 * Each tab keeps its own: switching to another conversation to look something up is not a
 * decision to throw away the message being composed in this one.
 */
export interface ChatDraft {
  imageReferences?: Record<string, string>
  text: string
  attachments: TFile[]
  /** The interceptor draft being edited; this mode travels with its text, not the editor. */
  editingDraftId?: string
  /** Ephemeral lifetime and send barrier; retained through editor remounts and content edits. */
  imports?: DraftImports<ChatDraft>
}

/** An automatic mailbox wake is valid only in the session/conversation that queued it. */
export interface DelegationWakeFence {
  externalWake?: boolean
  taskWakeId?: string
  taskWakeSequences?: number[]
  taskWakeText?: string
  fileWake?: FileWake
  fileTriggerChain?: string[]
  sessionId: string
  generation: number
  stopEpoch: number
}

/** A message queued while the agent was working, waiting for the next iteration. */
export interface QueuedMessage {
  ownerDeviceId?: string
  /** The waiting entry withdrawn by Send from here. */
  replacesQueueId?: string
  originalQueueId?: string
  id: string
  content: string
  attachments?: string[]
  /** The places it replies to, as in a sent question. */
  replyTo?: ChatReplyTo[]
  /** Data rather than a callback: saving/reopening must not turn a wake into an explicit send. */
  delegationWake?: DelegationWakeFence
}

export interface AiProvider {
  id: string
  name: string
  baseUrl: string
  /** Absent preserves Chat Completions. */
  apiMode?: 'chat-completions' | 'responses'
  /** Accepts prompt_cache_key. Absent enables only the direct OpenAI endpoint. */
  promptCacheKey?: boolean
  /** Optional identifying User-Agent; empty preserves the transport default. */
  clientName?: string
  apiKeyId: string // reference for Obsidian keychain
  /** Keys not sent to this address until a person allows it: an agent or an import set it. */
  unconfirmedAddresses?: UnconfirmedAddress[]
  models: AiModelConfig[]
}

export interface AiModelConfig {
  /** Stable configured-entry identity, separate from the API model id. */
  entryId?: string
  id: string
  name: string
  contextWindow: number
  maxTokens: number
  supportsReasoning: boolean
  /** Explicit off choice; absent preserves the provider's default. */
  reasoningDisabled?: boolean
  reasoningEffort?: 'low' | 'medium' | 'high'
  /** Idle request timeout in seconds; absent follows the shared AI setting. */
  requestTimeoutSeconds?: number
}

export interface AiPrompts {
  system: string
  titleGeneration: string
  titleSystem: string
  /** Asks the auxiliary model for the sentence shown on the card under a note this chat changed. */
  recapPrompt: string
  /** Asks the auxiliary model for the short summary shown under a chat's title in the history. */
  summaryPrompt: string
  compactPrompt: string
  /**
   * How an agent's memory is laid into its system prompt. `{{memory}}` stands for the list.
   * Optional because a prompts object saved before memory has none; blank means the default.
   */
  memoryTemplate?: string
  toolDescriptions: Record<string, string>
}

export type PermissionMode = 'confirm-all' | 'allow-edit' | 'allow-all'
export type ToolMode = 'off' | 'ask' | 'auto'

export const CHAT_MESSAGING_TOOL_MODES: Record<string, ToolMode> = {
  rename_chat: 'ask',
  set_file_trigger: 'ask',
  manage_file_triggers: 'auto',
  list_chats: 'auto',
  send_message_to_chat: 'ask',
}

/**
 * A note a chat wrote to, and when it last did.
 *
 * Per note rather than one timestamp per chat: the card under a note says when *this* note was
 * changed, and a chat that worked on three notes over a week would otherwise date all three by
 * whichever it touched last.
 */
export interface TouchedNote {
  path: string
  /** ISO timestamp of the last write this chat made to `path`. */
  at: string
}

export interface AiChatHistoryEntry {
  /** Phone windows do not certify message times or ownership. */
  phonePreview?: {
    mtime: number
    size: number
    modelId?: string
    attention?: ChatMetadata['attention']
    approvals?: { id: string; name: string }[]
  }
  /** Mirrored logical placement; the marker distinguishes old entries from unfiled chats. */
  treeFolderId?: string | null
  treeFolderIndexed?: boolean
  size?: number
  path: string
  title: string
  created: string
  /**
   * Mirrored from the chat file's `touched`, so the footer under a note never opens a chat.
   * The file is the source of truth; this is a cache rebuilt by `refreshHistory`.
   */
  notes?: TouchedNote[]
  /** Mirrored from the chat file's `recap`. */
  recap?: string
  /** Mirrored from the chat file's `summary`, for the card in the history. */
  summary?: string
  /** Mirrored from the chat file's `agentId`, for the badge on the card. */
  agentId?: string
  /**
   * When the chat's first and latest sent user/assistant turns were written, read out of its messages
   * (`messageTimes`) — what the history is ordered by. 0 for a chat with no messages; absent in
   * an entry made before they were kept, which has its file read once to fill them in.
   */
  firstMessageAt?: number
  lastMessageAt?: number
  /** Version of the derivation: older cached dates are re-read once, even at the same mtime. */
  messageTimesVersion?: number
  /**
   * The file's `mtime` when the three fields above were last read out of it.
   *
   * The index is this device's own cache (`chat-index.json`), which no sync carries: a chat
   * answered on a phone arrives here as a file whose entry on this machine names no notes at
   * all. So the file is
   * read back whenever it has moved on — and only then, because a chat folder is every
   * conversation ever had and each file is the whole of one.
   */
  mtime?: number
}

export interface AiSecret {
  /** Stable record identity, independent of its label and keychain slot; absent in older data. */
  id?: string
  name: string
  keyId: string // reference for Obsidian keychain
  /** HTTP(S) origins allowed for substitution; each device confirms new origins locally. */
  allowedOrigins?: string[]
}

export type ImageApiType = 'openai' | 'openrouter'

export interface ImageModelConfig2 {
  id: string
  name: string
  size: string // openai: 1024x1024, 1536x1024, etc.
  outputFormat: string // openai: png, jpeg, webp
  quality: string // openai: low, medium, high
}

export interface ImageProvider {
  id: string
  name: string
  apiType: ImageApiType
  endpoint: string // empty = default for apiType
  clientName?: string
  apiKeyId: string // keychain reference
  /** Keys not sent to this address until a person allows it: an agent or an import set it. */
  unconfirmedAddresses?: UnconfirmedAddress[]
  models: ImageModelConfig2[]
}

export const IMAGE_API_DEFAULTS: Record<ImageApiType, string> = {
  openai: 'https://api.openai.com/v1/images/generations',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
}

/** Parse "providerId::modelId" key */
export function parseImageModelKey(key: string): { providerId: string; modelId: string } | null {
  const sep = key.indexOf('::')
  if (sep < 0) return null
  return { providerId: key.slice(0, sep), modelId: key.slice(sep + 2) }
}

/** Resolve provider + model from key and providers list */
export function resolveImageModel(
  key: string,
  providers: ImageProvider[]
): { provider: ImageProvider; model: ImageModelConfig2 } | null {
  const parsed = parseImageModelKey(key)
  if (!parsed) return null
  const provider = providers.find((p) => p.id === parsed.providerId)
  if (!provider) return null
  const model = provider.models.find((m) => m.id === parsed.modelId)
  if (!model) return null
  return { provider, model }
}

export interface AiInterceptor {
  id: string
  name: string
  systemPrompt: string
  modelId: string // provider model id (resolved same way as auxiliaryModelId)
  contextDepth: number // 0 = no context, -1 = all messages, N = last N messages
}

export interface InterceptorChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: number
  /** Which interceptor said it, when several read the message. */
  by?: string
}

export interface VoiceSettings {
  kind?: 'chat' | 'speech' | 'local'
  localLanguage?: string
  speechEndpoint?: string
  speechModelId?: string
  speechApiKeyId?: string
  speechLanguage?: string
  clientName?: string
  modelId: string
  endpoint: string
  apiKeyId: string
  language: string
  /** Keys not sent to this address until a person allows it: an agent or an import set it. */
  unconfirmedAddresses?: UnconfirmedAddress[]
}

export interface RetrySettings {
  attempts: number
  firstDelayMs: number
  increaseWait?: boolean
  patterns?: string
}

export interface AiSettings {
  enabled: boolean
  providers: AiProvider[]
  activeProviderId: string
  activeModelId: string
  auxiliaryModelId: string
  sequentialAuxiliary: boolean
  /** Seconds to connect or wait for the next response chunk; not a total-turn limit. */
  requestTimeoutSeconds?: number
  /** Mobile-only silent audio; both modes are opt-in. */
  backgroundWhileAgents?: boolean
  backgroundAlways?: boolean
  permissionMode: PermissionMode
  toolModes: Record<string, ToolMode>
  scriptsEnabled: boolean
  scriptsFolder: string
  /** Skills here are offered regardless of an agent's scope. */
  skillsFolder?: string
  /**
   * Scripts put on the toolbar from the script library, by name: a button in every note's
   * toolbar on a computer, and a place on the phone's toolbar above the keyboard. A script's
   * own `// @toolbar` header line does the same without being listed here.
   */
  toolbarScripts: string[]
  /** Chat selection menu, in order; independent of reader.selectionScripts and @book. */
  chatSelectionScripts: import('@/scripting/selectionMenuScripts').SelectionMenuScript[]
  /**
   * Scripts run each time the plugin starts, in this order, each on the devices it names. A
   * script's own `// @startup` header line does the same without being listed here, after these.
   */
  startupScripts: StartupScript[]
  /** Skips every startup script until switched back: the way out when one breaks the start. */
  startupScriptsPaused: boolean
  /**
   * Whether scripts an agent wrote, scripts from other devices and templates that run code wait
   * for a review (`scripting/trust/scriptReviewSwitch.ts`). Off, nothing waits, on every device.
   */
  reviewScripts: boolean
  /**
   * A script that appears or changes without being written on this device waits to be
   * confirmed here before anything runs it. Whether a device checks is kept on the device
   * (`ScriptTrust.ts`); this is what arms a device that has not said otherwise.
   */
  confirmForeignScripts: boolean
  defaultScope: Array<{ type: 'file' | 'folder' | 'pattern' | 'group'; path: string }>
  defaultFullVaultAccess: boolean
  chatFolder: string
  /**
   * How much room, in megabytes, the copies that let a chat be rewound may take on this device.
   * Zero records nothing. See `rewind/ChatRewind.ts`.
   */
  rewindLimitMb: number
  /** Agent comment chats run on. The default agent when unset or pointing at a deleted one. */
  commentAgentId?: string
  /** Plain folder path — no template variables, so a marker's id is all a lookup needs. */
  commentFolder: string
  chatHistory: AiChatHistoryEntry[]
  braveSearchApiKey: string
  imageGenerationTimeLimitMinutes?: 0 | 2 | 5 | 10 | 30
  imageProviders: ImageProvider[]
  defaultImageModel: string // "providerId::modelId"
  secrets: AiSecret[]
  prompts: AiPrompts
  systemPromptFromNote: boolean
  systemPromptNotePath: string
  interceptors: AiInterceptor[]
  agents: AgentDefinition[]
  /** Id of the agent new chats start on. */
  defaultAgentId: string
  /** Voice input: which model turns speech into text, and where its key lives. */
  voice?: VoiceSettings
  /** Trying a failed request again on its own. Off unless asked for. */
  autoRetry?: RetrySettings
  /** MCP servers reached over HTTP, whose tools agents can be given. See `ai/mcp/`. */
  mcpServers?: McpServer[]
  /** Frozen upgrade-time alias ownership for legacy chats that have not yet been opened. */
  mcpLegacyToolMap?: McpLegacyToolMap
  /** @deprecated migrated to imageProviders */
  openRouterApiKey?: string
  /** @deprecated migrated to imageProviders */
  imageModel?: string
  /** @deprecated migrated to imageProviders */
  imageGeneration?: any
}

/**
 * The tool a comment chat uses to rewrite its own passage.
 *
 * Session-scoped: never in `createAgentTools()`, appended by `ChatSession.getTools` to a
 * comment that has a quote. Declared before `WRITE_TOOLS`, which names it.
 */
export const EDIT_SELECTION_TOOL = 'edit_selection'

/**
 * Tools that write to a file the vault already holds, or make a new one.
 *
 * These are what `allow-edit` stops asking about, which is why the list is shared: the
 * approval prompt offers that mode only for a call the mode would actually cover.
 */
/** Feature writes retain their own Off/Ask/On modes as well as the write permission gate. */
export const DECK_WRITE_TOOLS = ['deck_create', 'deck_edit']
export const WRITE_TOOLS = [
  'edit',
  'create',
  'zip',
  'replace',
  'write',
  EDIT_SELECTION_TOOL,
  ...DECK_WRITE_TOOLS,
]

/**
 * Tools whose success means a file in the vault changed — what links a chat to a note.
 *
 * Wider than `WRITE_TOOLS`: moving or copying a note produces one, and a note that arrived
 * that way was changed by the chat as surely as one it edited; so does `create_script`, whose
 * script lists its chats in the code view. `rm` is absent — a deleted note has no footer for
 * the link to show in.
 */
export const TOUCHING_TOOLS = [
  ...WRITE_TOOLS,
  'mv',
  'cp',
  'create_script',
  // A highlight written by an agent changes the book's highlights note, which then lists the chat.
  'book_highlight',
  'book_highlight_edit',
  'book_highlight_remove',
  'docx_edit',
  'xlsx_write',
  'canvas_create',
  'canvas_edit',
  'canvas_layout',
  'canvas_steps',
  'canvas_import_excalidraw',
]

/**
 * The tools that read the map — free, keyless, and on unless someone turns them off.
 *
 * Not core: they are the only tools that reach a third party without being asked to be
 * configured first, so a person who wants a vault that talks to nobody must be able to say no.
 */
export const MAP_TOOLS = ['geocode', 'places', 'route']

export const MAP_TOOL_MODES: Record<string, ToolMode> = {
  geocode: 'auto',
  places: 'auto',
  route: 'auto',
}

/**
 * The GitHub tools. They only read — GitHub itself stays read-only — and they are offered only
 * while the GitHub integration is on, so they are on for every agent unless turned off.
 */
export const GITHUB_TOOLS = [
  'github_views',
  'github_read',
  'github_pr_files',
  'github_file',
  'github_commits',
  'github_search',
  'github_grep',
  'github_open',
]

export const GITHUB_TOOL_MODES: Record<string, ToolMode> = Object.fromEntries(
  GITHUB_TOOLS.map((name) => [name, 'auto'])
)
/** New neutral names follow the ordinary default-Off policy, independently of aliases. */
export const FORGE_TOOLS = GITHUB_TOOLS.map((name) => name.replace(/^github_/, 'forge_'))

/** Tools always sent to agent, governed by permissionMode */
export const CORE_TOOLS = new Set([
  'read',
  'edit',
  'replace',
  'create',
  'zip',
  'rm',
  'mv',
  'cp',
  'ls',
  'find',
  'workspace',
  'read_image',
  // Reads a drawing as a picture, as `read_image` reads one.
  'look_at_drawing',
  'skill',
  'list_templates',
  'apply_template',
  // Read-only, one small call, and the thing that stops an agent guessing at this vault's own
  // conventions. The other doc tools are opt-in because they are only wanted while writing the
  // thing they describe; this one is wanted before touching anything.
  'query_docs',
  // Reads the rest of a result too long to send whole. Without it a shortened answer would be
  // a dead end, so every agent has it. See `resultStore.ts`.
  'read_result',
])

/**
 * The book tools that only read. A discussion about words in a book (`CommentAnchor.cfi`) is
 * given them whatever its agent's tool modes say, scoped to the book.
 */
export const BOOK_READ_TOOLS = new Set([
  'book_views',
  'book_contents',
  'book_read',
  'book_search',
  'book_open',
  'book_list',
  'book_highlights',
])

/** The book tools that write: highlights and bookmarks, never the book file itself. */
export const BOOK_WRITE_TOOLS = [
  'book_highlight',
  'book_highlight_edit',
  'book_highlight_remove',
  'book_bookmark',
]

/**
 * Every agent reads books without asking — only those in its scope — and asks before it marks one,
 * as it asks before editing a note. Someone who set a mode by hand keeps it (`enableBookTools`).
 */
export const BOOK_TOOL_MODES: Record<string, ToolMode> = {
  ...Object.fromEntries([...BOOK_READ_TOOLS].map((name) => [name, 'auto'])),
  ...Object.fromEntries(BOOK_WRITE_TOOLS.map((name) => [name, 'ask'])),
}

/**
 * The linter's tools: reading what the rules find runs on its own, applying the fixes asks first,
 * as editing a note does. Someone who set a mode by hand keeps it (`enableLintTools`).
 */
export const LINT_TOOL_MODES: Record<string, ToolMode> = { lint: 'auto', lint_fix: 'ask' }
export const DIAGRAM_TOOL_MODES: Record<string, ToolMode> = { check_diagram: 'auto' }

/** Word tools have independent Off/Ask/On modes, like book tools. */
export const DOCX_TOOL_MODES: Record<string, ToolMode> = {
  docx_views: 'auto',
  docx_read: 'auto',
  docx_search: 'auto',
  docx_edit: 'ask',
}

/** Workbook read tools have independent modes; writes are added separately. */
export const XLSX_TOOL_MODES: Record<string, ToolMode> = {
  xlsx_sheets: 'auto',
  xlsx_read: 'auto',
  xlsx_search: 'auto',
  xlsx_write: 'ask',
}

/** Canvas tools are independently Off/Ask/On, not bypassed by the core file-write mode. */
export const CANVAS_TOOL_MODES: Record<string, ToolMode> = {
  canvas_read: 'auto',
  look_at_canvas: 'auto',
  canvas_create: 'ask',
  canvas_edit: 'ask',
  canvas_layout: 'ask',
  canvas_steps: 'ask',
  canvas_export: 'ask',
  canvas_import_excalidraw: 'ask',
}

/**
 * The tools over runs the debugger recorded: reading a run's bounded views is on its own; a mark,
 * a record point and a note about a run ask first, as editing a note does. The saved requests'
 * tools stand with them.
 */
export const TRACE_TOOL_MODES: Record<string, ToolMode> = {
  trace_runs: 'auto',
  trace_timeline: 'auto',
  trace_shape: 'auto',
  trace_slice: 'auto',
  trace_diff: 'auto',
  trace_find: 'auto',
  trace_follow: 'auto',
  trace_mark: 'ask',
  trace_point_add: 'ask',
  trace_point_remove: 'ask',
  trace_point_list: 'auto',
  trace_note: 'ask',
  // The project's saved requests, in the same section: reading them is on its own, saving one and
  // sending one ask first, the send showing exactly what goes.
  http_requests: 'auto',
  http_request_read: 'auto',
  http_send_result: 'auto',
  http_request_save: 'ask',
  http_send: 'ask',
  http_import: 'ask',
}

/** Personal device data: ask before every request unless the person chooses another mode. */
export const LOCATION_TOOL_MODES: Record<string, ToolMode> = { current_location: 'ask' }

/**
 * The analytics tools only read and compute, so every agent has them on its own. Someone who set
 * a mode by hand keeps it (`enableAnalyticsTools`).
 */
export const ANALYTICS_TOOL_MODES: Record<string, ToolMode> = {
  read_data: 'auto',
  analyze_data: 'auto',
}

export const NODE_ACTION_TOOLS = [
  'node_delegations',
  'node_delegate',
  'node_delegation_send',
  'node_delegation_status',
  'node_delegation_cancel',
  'node_command_run',
  'node_command_status',
  'node_command_cancel',
  'manage_background_tasks',
  'node_git_integrate',
]
/** Node tools that only act on what their parent tool started, and follow its permission. */
export const NODE_ACTION_PARENTS: Record<string, string> = {
  node_delegations: 'node_delegate',
  node_delegation_status: 'node_delegate',
  node_delegation_send: 'node_delegate',
  node_delegation_cancel: 'node_delegate',
  node_command_status: 'node_command_run',
  node_command_cancel: 'node_command_run',
  manage_background_tasks: 'node_command_run',
}
export const NODE_ACTION_DEFAULTS: Record<string, ToolMode> = Object.fromEntries(
  NODE_ACTION_TOOLS.map((name) => [name, 'off'])
)

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  providers: [],
  activeProviderId: '',
  activeModelId: '',
  auxiliaryModelId: '',
  sequentialAuxiliary: false,
  requestTimeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
  backgroundWhileAgents: false,
  backgroundAlways: false,
  permissionMode: 'confirm-all',
  toolModes: {
    rename_chat: 'ask',
    set_file_trigger: 'ask',
    manage_file_triggers: 'auto',
    list_chats: 'auto',
    send_message_to_chat: 'ask',
    web_search: 'auto',
    chart_docs: 'auto',
    ...DIAGRAM_TOOL_MODES,
    script_api_docs: 'auto',
    // The map tools need no key and no account, so there is nothing for a person to set up
    // before asking where something is. See `enableMapTools` for the agents that already exist.
    ...MAP_TOOL_MODES,
    ...LOCATION_TOOL_MODES,
    ...GITHUB_TOOL_MODES,
    ...BOOK_TOOL_MODES,
    ...DOCX_TOOL_MODES,
    ...XLSX_TOOL_MODES,
    ...CANVAS_TOOL_MODES,
    ...TRACE_TOOL_MODES,
    ...NODE_ACTION_DEFAULTS,
  },
  scriptsEnabled: false,
  scriptsFolder: '',
  skillsFolder: '',
  toolbarScripts: [],
  chatSelectionScripts: [],
  startupScripts: [],
  startupScriptsPaused: false,
  reviewScripts: true,
  confirmForeignScripts: false,
  defaultScope: [],
  defaultFullVaultAccess: false,
  chatFolder: 'AI/Chats/{{name}}',
  rewindLimitMb: 100,
  commentFolder: 'AI/Comments',
  chatHistory: [],
  braveSearchApiKey: '',
  imageGenerationTimeLimitMinutes: 0,
  imageProviders: [],
  defaultImageModel: '',
  secrets: [],
  systemPromptFromNote: false,
  systemPromptNotePath: '',
  interceptors: [],
  agents: [],
  defaultAgentId: '',
  mcpServers: [],
  prompts: {
    system:
      "You are an AI assistant integrated into Obsidian note-taking app through the Abele plugin. You can read, create, edit, delete, and move files in the user's vault. You can also search the web.\n\nWhen working with files, always explain what you're about to do before doing it. Be concise but thorough.",
    titleGeneration:
      'Generate a short title (3-6 words, no quotes) for this conversation:\n\n{{messages}}',
    titleSystem: 'You generate concise chat titles. Reply with ONLY the title, nothing else.',
    recapPrompt:
      'In one sentence (max 20 words, no quotes), say what was done in this conversation and to which notes:\n\n{{messages}}',
    summaryPrompt:
      'In one or two sentences (max 35 words, no quotes), say what this conversation is about and what came out of it. Write in the language of the conversation:\n\n{{messages}}',
    memoryTemplate: DEFAULT_MEMORY_TEMPLATE,
    compactPrompt: `Write a detailed continuation summary in the language of the conversation, with these sections:
1. Owner request and purpose: what the owner asked for and why.
2. Owner messages verbatim: preserve EVERY owner message, especially prohibitions, corrections and superseding instructions. Keep their order and exact words; preserve earlier verbatim messages from a previous summary too.
3. Completed work and decisions: distinguish shipped/finished tasks from pending work. Do not reopen completed tasks.
4. Files, commands and errors: relevant paths, code changes, commands, failures and how they were fixed.
5. Current work: the task in progress at the moment of compaction, its state and constraints.
6. Next step: quote the latest owner instruction and state only the next action that follows from it. If none is authorised, say so. Never substitute an older task or override a prohibition.
This summary is the record of the earlier conversation, not a new instruction. The unchanged recent messages after it take precedence. Reply with only the summary, without calling tools. Use the conversation above.`,
    // Overrides only: a tool's default description is its own (`toolDescriptionOverrides`).
    toolDescriptions: {},
  },
}

/** Migrate old boolean permissions to toolModes map */
export function migrateOldPermissions(
  metadata: Record<string, any> | null,
  config: Record<string, any>
): Record<string, ToolMode> {
  const modes: Record<string, ToolMode> = {}

  const mapping: Array<{ keys: string[]; tools: string[] }> = [
    { keys: ['allowWebSearch'], tools: ['web_search'] },
    { keys: ['allowFetch'], tools: ['fetch'] },
    { keys: ['allowDownload'], tools: ['download_image', 'download_file'] },
    { keys: ['allowImageGeneration'], tools: ['generate_image', 'edit_image'] },
    { keys: ['allowEvalJs'], tools: ['eval_js'] },
    { keys: ['allowDelegate'], tools: ['delegate'] },
    { keys: ['allowCreateScript'], tools: ['create_script'] },
    { keys: ['allowReadLogs'], tools: ['read_logs'] },
    { keys: ['allowReadBacklinks'], tools: ['read_backlinks'] },
    { keys: ['allowReadTransactions'], tools: ['read_transactions'] },
    { keys: ['allowReadTasks'], tools: ['read_tasks'] },
    { keys: ['allowOpenFile'], tools: ['open'] },
  ]

  for (const entry of mapping) {
    const key = entry.keys[0]
    const value = metadata?.[key] ?? config[key]
    const mode: ToolMode = value ? 'auto' : 'ask'
    for (const tool of entry.tools) {
      modes[tool] = mode
    }
  }

  // Migrate per-script permissions
  const allowScripts = metadata?.allowScripts ?? config.allowScripts
  const allowedScripts = {
    ...(config.allowedScripts || {}),
    ...(config.scriptToolToggles || {}),
    ...(metadata?.allowedScripts || {}),
  }
  for (const [toolName, allowed] of Object.entries(allowedScripts)) {
    modes[toolName] = allowed ? 'auto' : 'ask'
  }
  // If blanket allowScripts was on, mark script_api_docs as auto
  if (allowScripts) {
    modes['script_api_docs'] = 'auto'
  }

  return modes
}

export interface ChatMessageUsage {
  input: number
  output: number
  cacheRead?: number
  cacheWrite?: number
  total: number
  speed?: number // output tokens per second
}

export interface ChatMessageDiff {
  old: string
  new: string
}

/** Where a delegated run's transcript lives, hung off the tool call that started it. */
export interface SubAgentRunRef {
  runId: string
  agentId: string
  agentName: string
  /** Path of the run file, for opening the branch in its own tab. */
  path: string
  status: 'running' | 'done' | 'error' | 'aborted'
  branchCount: number
}

/**
 * A place of the agent's words a question replies to: one of its messages, or words selected in
 * it. It stands in the question's text where the person put it, their own words around it.
 */
export interface ChatReplyTo {
  messageId: string
  /** The words answered; the message's opening when it was answered as a whole. */
  quote: string
  /** Where the words start in the message's rendered text, when they were selected. */
  start?: number
  /** Where it stands in the question's text, as an offset; absent, at its start. */
  at?: number
}

export interface ChatMessage {
  id: string
  parentId?: string
  /** Explicit context cut on this continuation's first record; references its parent message. */
  branchCutAfter?: string
  role: 'user' | 'assistant' | 'tool-call' | 'tool-result' | 'system'
  content: string
  /** Plain failure explanation, separate from model answer content. */
  error?: string
  /** The accepted input to resend after a failed node turn. */
  retryInputId?: string
  thinking?: string
  toolCallId?: string
  toolName?: string
  toolParams?: Record<string, unknown>
  toolStatus?: 'pending' | 'approved' | 'rejected' | 'modified'
  /** Stop outcome is separate from the result: an unfinished call has no fake result. */
  toolExecution?: import('./client/toolInterruption').ToolInterruption
  toolResult?: string
  /** Bounded live output preview while a whole-computer command is running. */
  hostCommandOutput?: string
  /** Shared host operation admitted for this tool call. */
  hostOperation?: {
    id: string
    node: string
    kind: 'write' | 'edit' | 'run'
    title?: string
    startedAt?: number
    runId?: string
    terminal?: { state: string; exitCode: number | null; finishedAt?: number }
  }
  /** Node-side change journal entry for an explicitly restorable whole-computer edit. */
  hostFileChange?: { node: string; path: string; changeId: string }
  /** Command identity retained independently of a paged result preview. */
  nodeCommandRun?: { session_id: string; run_id: string }
  /** Submitted wire operation, attached before approval or command completion. */
  nodeCommandOperation?: string
  /** A successfully saved image, copied from the tool's own result details, never model text. */
  toolImagePath?: string
  toolWebPage?: { url: string; title?: string }
  toolDiff?: ChatMessageDiff
  /** Node turn identity; a live provider process may handle many turns. */
  nodeTurnId?: string
  /** What another agent calls its tool call, in words («Edit src/app.ts»), when it says. */
  toolTitle?: string
  /** The connected Obsidian executor, independent of native node file locations. */
  toolDevice?: string
  /** The file a tool call works on, as its agent reports it. */
  toolPath?: string
  /** All structured locations reported by a provider, retained in saved history. */
  toolPaths?: string[]
  /** The node place captured at execution, independent of later chat selections. */
  toolNodeTarget?: import('./nodeScope').NodeScopeTarget
  /** A map a tool drew — shown under the call, the way a diff or a screenshot is. */
  toolMap?: MapBlock
  usage?: ChatMessageUsage
  attachments?: string[]
  /** The places of the agent's words this question replies to, each where it stands in it. */
  replyTo?: ChatReplyTo[]
  timestamp: number
  draft?: boolean
  /** This assistant text ended early and cannot stand in for a finished private reply. */
  incompleteReply?: true
  interceptorName?: string
  interceptorChat?: InterceptorChatMessage[]
  interceptorCollapsed?: boolean
  /** The interceptor was a script: there is nobody to reply to in the side conversation. */
  interceptorScript?: boolean
  /**
   * Where a held message stands in its interceptors: the one it waits at (`at` counts from 1 among
   * the `of` that read messages, `entry` is its id) and, when that one failed or was stopped, why.
   * Send goes on with the next one; after a failure Retry runs that one again and Send as is skips
   * the rest. Absent on drafts held before lists, which Send sends.
   */
  interceptorWait?: { entry: string; at: number; of: number; error?: string }
  /**
   * The interceptor is reading this finished answer and may replace it. Set only on the copy the
   * chat view draws while it reads, never stored; the replacement lands as a revision by the
   * interceptor, a failure in the side conversation. With several in a row, `at` of `of` says
   * which one is reading now.
   */
  answerCheck?: { by: string; at?: number; of?: number }
  subAgentRun?: SubAgentRunRef
  chatLetter?: import('@/chats/chatLetters').ChatLetter
  sentTo?: import('@/chats/chatLetters').LetterChat
  /** Owner annotations and accepted versions travel with this message record. */
  highlights?: ReplyHighlight[]
  revisions?: ReplyRevision[]
  /** Durable selections, separate from semantic edits and model history. */
  selection?: ChatSelectionData
  /** Verified card-decoration evidence; anchor creation never populates it. */
  decorationOperations?: ChatDecorationOperation[]
  /** A side agent's proposal; never applied by the tool itself. */
  replyProposal?: ReplyProposal
  /**
   * A node tool refused for want of access, with where it wanted to go: the call's line offers
   * what would let it through (`ai/tools/node/accessRefusal.ts`).
   */
  nodeAccessRefusal?: NodeAccessRefusal
  /** A message another session on the node wrote to this one: who, and the way to its chat. */
  fromSession?: { id: string; title: string; agent?: string; path?: string }
  /** A line a node session draws itself: compacting, compacted, woken by a background task. */
  sessionMark?: SessionMark
  compactionCounts?: { before: number; after: number }
  /** The plan an agent keeps while it works, as it stands now: drawn where it first appeared. */
  sessionPlan?: SessionPlanEntry[]
}

/** Where a comment chat sits: the note holding its marker, and the text it was made on. */
export interface CommentAnchor {
  /** The selection originated in a code block. */
  code?: boolean
  /** The note the comment is in — or, when `message` is set, the chat whose answer it is on. */
  note: string
  /** The selected text. Absent for a cursor comment, which is anchored to a point. */
  quote?: string
  /**
   * The answer a comment in a chat is about, by message id. Set only for those: `note` then
   * names the chat file, and the passage is found through that chat's `comments`.
   */
  message?: string
  /**
   * The place in a book or PDF a discussion is about, as a highlight keeps it (an EPUB CFI; a
   * PDF page's text has one too). Set only for those: `note` then names the book, whose
   * highlights note lists the discussion — no marker is written anywhere.
   */
  cfi?: string
}

/**
 * A comment on a passage of one of this chat's answers, kept in the chat's own metadata — an
 * answer is drawn from markdown and has no text of ours to carry a marker in.
 */
export interface MessageComment {
  /** The comment's id, which is its file's basename in the comment folder. */
  id: string
  /** The answer it is on. */
  message: string
  /** The words selected, as the reader saw them. Absent for a comment on the whole answer. */
  quote?: string
  /** Where the quote starts in the answer's rendered text; the quote is looked for there first. */
  start?: number
}

export interface ChatMetadata {
  /** A chosen title is never replaced by background title generation. */
  manualTitle?: boolean
  /** Logical tree placement, independent of the transcript path. Null means root. */
  treeFolderId?: string | null
  type: 'abele-chat'
  /** Discussion identity survives file renames; legacy files acquire their original basename. */
  commentId?: string
  /** Canonical location lets copies retain a deterministic reference to their original. */
  commentLocation?: string
  /** Explicit local execution evidence; absent in older files, never inferred from prose. */
  attention?: import('@/agents/attention').LocalAttention
  /** Lazily allocated durable selection identity; never the rewind key or a path. */
  chatId?: string
  /** Reserved binding recovery contract; kept through saves and compaction, never replayed here. */
  bindingRecovery?: ChatBindingRecovery[]
  /** Unsent messages; attachments are vault paths, just like ordinary chat bubbles. */
  queuedMessages?: QueuedMessage[]
  withdrawnQueue?: { id: string; at: number; delivered?: true; settled?: true }[]
  /** Which agent the chat runs on. Absent in chats saved before agents existed. */
  agentId?: string
  /** Legacy: tool groups revealed before sections existed; read once as `openToolSections`. */
  revealedToolGroups?: string[]
  /**
   * Tool sections open before this chat's own history — inherited by a delegated run, or carried
   * over from `revealedToolGroups`. Sections the chat opens itself are derived from its branch.
   */
  openToolSections?: string[]
  /** Absent means an ordinary chat. A comment keeps its kind once expanded, see `anchor`. */
  kind?: 'chat' | 'comment'
  /** Set for a comment and for a chat expanded from one, so the marker still finds the file. */
  anchor?: CommentAnchor
  /** Comments asked about passages of this chat's answers. Absent when there are none. */
  comments?: MessageComment[]
  /** Notes this chat wrote to, deduped by path, in the order they were first written. */
  touched?: TouchedNote[]
  /** One sentence on what this chat did, by the auxiliary model. Regenerated after a write. */
  recap?: string
  /**
   * A sentence or two on what the chat is about, by the auxiliary model, for the history list.
   * Written from the conversation's text alone — never from what its tools returned.
   */
  summary?: string
  /** Only what this chat changed relative to its agent. */
  overrides?: SessionOverrides
  /** How far `overrides.scope` has followed the renames each device has seen. */
  scopeMarks?: ScopeMarks
  providerId: string
  modelId: string
  created: string
  title?: string
  pendingAutomaticTurn?: boolean
  pendingToolCalls?: Array<{
    id: string
    name: string
    arguments: Record<string, unknown>
    permissionKey?: string
    destinationKey?: string
  }>
  permissionMode?: PermissionMode
  toolModes?: Record<string, ToolMode>
  // Legacy fields for backwards compatibility (read-only during migration)
  allowWebSearch?: boolean
  allowFetch?: boolean
  allowDownload?: boolean
  allowWiseModel?: boolean
  allowImageGeneration?: boolean
  allowEvalJs?: boolean
  allowCreateFiles?: boolean
  allowDelegate?: boolean
  allowScripts?: boolean
  allowedScripts?: Record<string, boolean>
  allowCreateScript?: boolean
  allowReadLogs?: boolean
  allowReadBacklinks?: boolean
  allowReadTransactions?: boolean
  allowReadTasks?: boolean
  allowOpenFile?: boolean
  scopeEntries?: Array<{ type: 'file' | 'folder' | 'pattern' | 'group'; path: string }>
  fullVaultAccess?: boolean
  activeLeafId?: string
  /** A selected assistant/call boundary awaiting an explicit new continuation. */
  pendingBranchCut?: string
  customSystemPrompt?: string
  customSystemPromptNotePath?: string
  interceptorAgentId?: string
  interceptorContextDepth?: number
  /** Agent or script review without holding the message; stored only for a chat's explicit override. */
  interceptorReplyOnly?: boolean
  /** What this chat's interceptor checks; stored only for a chat's explicit override. */
  interceptorChecks?: 'message' | 'answer' | 'both'
  /** The interceptor script this chat chose, by name; with `interceptorAgentId`, only as an override. */
  interceptorScript?: string
  /** Only messages matching this regular expression go to the interceptor; empty means all. */
  interceptorPattern?: string
  /** @deprecated pre-agent chats stored the interceptor id here; migrated on load. */
  activeInterceptorId?: string
  /**
   * This chat's own interceptors, in their order; absent follows the agent, empty is Off. The
   * single `interceptor*` fields above mirror its first switched-on entry for older builds.
   */
  interceptors?: InterceptorEntry[]
}
