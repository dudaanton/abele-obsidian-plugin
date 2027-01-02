import { fileTriggerEntries } from '@/automations/VaultFileTriggers'
import { testComponent } from './componentAccess'
import { measureSynchronousCpuWork } from './synchronousCpuWork'
/**
 * Exposes internals to end-to-end tests driving the app through `obsidian eval`.
 *
 * The plugin's singletons live in module scope inside the bundle, so `obsidian eval` has no
 * way to reach them — `app.plugins.plugins.abele` only carries Obsidian's own Plugin fields.
 * This module hangs a small, explicit surface off `window` instead.
 *
 * The call site permits development or the explicit test-build flag. Both are compiled
 * away in releases; the production module fence also excludes this graph. Test builds
 * can therefore exercise the production runtime without exposing this API in releases.
 */
export { syncTransportForTests } from './syncTransportOverride'
import { EditorView } from '@codemirror/view'
import { setTestLocale } from './i18nLocale'
const codeView = (element: HTMLElement) => EditorView.findFromDOM(element)
import { eink, setEink } from '@/reader/eink'
import { setZen, zen } from '@/reader/zen'
import { ScopeResolver } from '@/ai/ScopeResolver'
import { ChatService } from '@/ai/ChatService'
import { mountDebugSource } from '@/debugger/sourceExtension'
import { openTraceRun, openTraceValue } from '@/debugger/trace/TraceTabs'
import { DebuggerService } from '@/debugger/DebuggerService'
import { openDebuggerMenuFixture, closeDebuggerMenuFixture } from './debuggerMenuScreen'
import {
  openDebuggerReconnectFixture,
  closeDebuggerReconnectFixture,
  debuggerReconnectFixtureState,
} from './debuggerReconnectScreen'
import {
  openDebuggerAccessFixture,
  closeDebuggerAccessFixture,
  retryDebuggerAccessFixture,
  openDebuggerGrantsFixture,
} from './debuggerAccessScreen'
import { readAgentTraceTimeline } from './readAgentTraceTimeline'
import { RequestsService } from '@/requests/RequestsService'
import { openRequestTab } from '@/requests/actions'
import { openRequestsView } from '@/requests/views'
import { chatCodeSelection, insertCodeSelection } from '@/views/codeSelectionHost'
import { NodeConnection, NodeService } from '@/node/NodeService'
import { nodeErrorFixtureState } from './nodeErrorsFixture'
import { AgentsService } from '@/agents/AgentsService'
import { NodePathService } from '@/node/NodePathService'
import { openNodeRepository } from '@/node/openRepository'
import {
  openNodeRepositoryFixture,
  closeNodeRepositoryFixture,
  NODE_REPOSITORY_SCREENS,
} from './nodeRepositoryScreen'
import {
  openNodeSessionFixture,
  openAgentPickerFixture,
  closeAgentPickerFixture,
  openRegularChatFixture,
  closeRegularChatFixture,
  closeNodeSessionFixture,
  nodeSessionCalls,
} from './nodeSessionScreen'
import { NodeClientStore } from '@/node/NodeClientStore'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { PromptSchema } from '@abele/node-protocol'
import { NodeDeviceKeyStore } from '@/node/NodeDeviceKeyStore'
import {
  generateIdentity,
  fingerprint,
  signProof,
  verifyProof,
  responseSchema,
} from '@abele/channel-protocol'
import { pairedLoopbackTransport } from './nodePairedTransport'
import { giveObsidianChatAccess } from '@/ai/tools/node/owner'
const nodePairingCrypto = { generateIdentity, fingerprint, signProof, verifyProof }
import { CommentService } from '@/ai/CommentService'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatSearchIndex } from '@/ai/ChatSearchIndex'
import { GlobalStore } from '@/stores/GlobalStore'
import { collectEntries as collectTransferEntries } from '@/transfer/entries'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { nodeToolRunners } from '@/node/nodeAgentTools'
import { AbeleConfig } from '@/services/AbeleConfig'
import { originalNotePlaceHookTypes } from './notePlaceHooks'
import { secrets } from '@/secrets/SecretStore'
import { NoteRelations } from '@/entities/NoteRelations'
import { Log } from '@/entities/Log'
import { Journal } from '@/entities/Journal'
import { TimeEntry } from '@/entities/TimeEntry'
import { TemplateService } from '@/templates/TemplateService'
import { UserTemplate } from '@/templates/UserTemplate'
import { TransactionNoteTemplate } from '@/templates/TransactionNoteTemplate'
import { ScriptService } from '@/scripting/ScriptService'
import { SelectionScriptPicker } from '@/scripting/SelectionScriptPicker'
import { ScriptTrust } from '@/scripting/ScriptTrust'
import { LinterService } from '@/linter/LinterService'
import { lintInView } from '@/linter/LinterView'
import { openIssue } from '@/linter/openIssue'
import { ScriptRuns } from '@/scripting/ScriptRuns'
import { AutomationService } from '@/automations/AutomationService'
import { ScriptViewService } from '@/scripting/view/ScriptViewService'
import { captureVisible, createScreenshotTool } from '@/ai/tools/ScreenshotTool'
import { captureScreenshotClone } from '@/ai/tools/screenshotClone'
import slideImageRenderer from 'dom-to-image-more'
import { createGeocodeTool, createPlacesTool, createRouteTool } from '@/ai/tools/GeoTools'
import { createGithubTools } from '@/ai/tools/github'
import { createAgentTools } from '@/ai/tools'
import { renderMap } from '@/helpers/mapRender'
import { blockProbes } from './blockProbes'
import { normalizeMapBlock } from '@/helpers/mapConfig'
import { reviewKeyDestinations } from '@/secrets/destinationReview'
import { approveScriptKeyRequest } from '@/secrets/requestApproval'
import { desktopTransport, getDesktopNet } from '@/helpers/netTransport'
import { request as networkRequest, setRequestTransport } from '@/helpers/http'
import { OpenAIClient } from '@/ai/client/OpenAIClient'
import { transcribe } from '@/ai/transcription'
import { openLiveSpeech, speechStore, stopLocalSpeech } from '@/audio/local/runtime'
import { downloadSpeechFile, SPEECH_FILES } from '@/audio/local/models'
import { dictate } from '@/audio/voiceModal'
import { buildScriptContext } from '@/scripting/ScriptContext'
import { prepareImageForApi } from '@/ai/imagePrep'
import { importExternalFile, resolveAttachmentsForApi } from '@/ai/attachments'
import { normalizeImageImport } from '@/media/imageImport'
import { McpService } from '@/ai/mcp/McpService'
import { githubUsers } from '@/github/users'
import { calendars } from '@/calendars/CalendarService'
import { exchangeRates } from '@/finance/rates/exchangeRates'
import { createBookTools } from '@/ai/tools/BookTools'
import { setKeyboardDiagnostics } from '@/helpers/keyboardDiagnostics'
import { confirmProtocolWrite } from '@/helpers/protocolConfirm'
import { openIconPicker } from './openIconPicker'
import { openSecretsList } from './openSecretsList'
import { tokenUi } from '@/sync/tokenUi'
import { openMcpServer } from './openMcpServer'
import { openRewind } from './openRewind'
import { openDialog, dialogNames } from './openDialog'
import { showOffer } from '@/changelog/register'
import { ChatRewind } from '@/ai/rewind/ChatRewind'
import { memoryStore } from '@/ai/rewind/RewindStore'
import { showFormModal } from '@/scripting/formModal'
import { embeddedViews, isEmbeddedEditorAvailable } from '@/editor/embeddedEditor'
import {
  TFile,
  Component,
  Modal,
  loadPdfJs,
  MarkdownRenderer,
  MarkdownPreviewRenderer,
  requestUrl,
  editorLivePreviewField,
} from 'obsidian'
import { renderUntrustedMarkdown } from '@/markdown/renderUntrusted'
import { renderGithubMarkdown } from '@/github/safeMarkdown'
import { tablePage } from '@/reader/figures'
import { placeDiagram } from '@/mermaid/renderMermaid'
import { GithubClient } from '@/github/client'
import { singleHopRequest } from '@/github/transport'
import { connectionApproval } from '@/github/approveConnection'
import { endpoints } from '@/github/urls'
import { openImageInk } from '@/drawing/files'
import { previewImage } from '@/commands/utilityDialogs'
import { transportOf } from '@/sync/environment'
import { desktopTransport as syncDesktopTransport } from '@/sync/desktopTransport'
import { ObsidianFileSystem } from '@/sync/ObsidianFileSystem'
import { IndexedDbStateStore } from '@/sync/IndexedDbStateStore'
import { WriteJournal } from '@/sync/writeJournal'
import { resetSyncTokenState, captureSyncTokenOwnership } from './resetSyncTokenState'
import type { TokenPoolResetRequest } from './resetTokenPool'
import { wipePhonePool, wipePool, verifyPoolWipe } from './wipePhonePool'
import type { PhoneWipeIdentity } from './phonePoolWipe'
import { ExternalState } from '@/sync/external/state'
import { ExternalFileHost } from '@/sync/external/ObsidianExternalFileHost'
import {
  checkedVaultPort,
  setGatedAdapterMethod,
  ungatedAdapterMethod,
  vaultDisk,
  vaultInstallationEpoch,
} from '@/sync/vaultPathLinks'
import { BoundedVaultIo } from '@/sync/boundedVaultIo'
import { AttachmentStore } from '@/sync/external/attachmentStore'
import { pluginRepresentation } from '@/sync/external/pluginRepresentation'
import { RuntimeFence } from '@/sync/external/recovery'
import { tokenSyncProbe } from './tokenSyncProbe'
import { holdTokenDownload } from './holdTokenDownload'
import {
  nativeSyncTransportSnapshot,
  setNativeSyncTimeoutForTests,
  mobileTransferMemory,
} from '../sync/mobileTransport'
import { externalFileSnapshot } from '../sync/external/ObsidianExternalFileHost'
import type { TokenEngineRuntime } from '@/sync/tokenEngineRuntime'
import { scan, SyncEngine, RecoveryBarrier } from '@abele/sync-sdk/core'
import { activateScriptProvenance } from '@/scripting/trust/scriptTrustStorage'
import { scriptForExecution } from '@/scripting/trust/scriptExecutionGate'
import { showScriptApproval, scriptApprovalDialog } from '@/scripting/trust/scriptApprovalPrompt'
import * as bookSafety from '@/reader/bookSafety'
import { BOOK_VIEW_TYPE, bookViews, readerTestHooks } from '@/reader/BookView'
import { openEpub } from '@/reader/openBook'
import { readerFonts } from '@/reader/readerFonts'
import type { Plugin } from 'obsidian'
import * as analytics from '@/analytics'
import { createCanvasProbe } from './canvasProbe'
import { openDesignCatalogue, closeDesignCatalogue } from './designCatalogue'

export interface GroupResolveMeasurement {
  /** Wall-clock milliseconds spent inside a single uncached resolve(). */
  ms: number
  /** Number of paths the scope resolved to. */
  resolved: number
  /** Times the vault file list was walked — one per group node indicates quadratic behaviour. */
  getFilesCalls: number
  /** Times a wikilink was resolved to a destination file. */
  linkResolutions: number
  /** Times a file's metadata cache was read. */
  fileCacheReads: number
  /** Total markdown files in the vault, for context. */
  vaultFiles: number
}

export interface NoteRelationsMeasurement {
  /** Wall-clock milliseconds spent building the relation set. */
  ms: number
  /** Sorted paths gathered into each bucket. */
  tasks: string[]
  logs: string[]
  transactions: string[]
  timeEntries: string[]
  notes: string[]
  /** Times the markdown file list was walked — the journal date sweep does this. */
  getMarkdownFilesCalls: number
  fileCacheReads: number
  linkResolutions: number
  vaultFiles: number
}

export interface ResponsivenessSample {
  /** Longest stretch the main thread failed to service a 16ms timer, in milliseconds. */
  longestStallMs: number
  /** Milliseconds the measured operation itself occupied the main thread. */
  operationMs: number
  /** Renderer CPU consumed during the synchronous operation, excluding scheduler wait. */
  operationCpuMs: number
  /** Timer ticks observed during the sampling window. */
  ticks: number
  /** Paths the operation resolved to, for context. */
  resolved: number
  /** The same resolution's calls into the vault, counted as `measureGroupResolve` counts them. */
  counts: Omit<GroupResolveMeasurement, 'ms' | 'resolved'>
}

export interface NoteRenderSample {
  /** Longest stretch the main thread failed to service a 16ms timer, in milliseconds. */
  longestStallMs: number
  /** Sum of every stall beyond one frame — total time the UI was unusable. */
  totalStalledMs: number
  /** Elements below the note's footer once rendering settled. */
  footerNodes: number
  /** Per-list element counts, so a regression can be attributed to one list. */
  noteRows: number
  logs: number
  taskViews: number
  dateBlocks: number
  markdownBlocks: number
  /** Set once the sample is complete; poll this rather than awaiting across `eval`. */
  done: boolean
}

interface AbeleTestApi {
  fileTriggerEntries: typeof fileTriggerEntries
  removeMediaScanFixtureNote(): Promise<void>
  component: typeof testComponent
  setTestLocale: typeof setTestLocale
  syncStartup(): ReturnType<import('@/sync/tokenUi').TokenUi['startupSnapshot']>
  syncScans(): {
    id: string
    scans: ReturnType<import('@/sync/exchangeTrace').ExchangeTrace['snapshot']>['scans']
    firstSync:
      | ReturnType<import('@/sync/exchangeTrace').ExchangeTrace['snapshot']>['firstSync']
      | null
    active: ReturnType<import('@/sync/exchangeTrace').ExchangeTrace['snapshot']>['active']
  }[]
  canvasProbe: ReturnType<typeof createCanvasProbe>
  openDesignCatalogue: typeof openDesignCatalogue
  closeDesignCatalogue: typeof closeDesignCatalogue
  rendering: {
    Component: typeof Component
    Modal: typeof Modal
    loadPdfJs: typeof loadPdfJs
    MarkdownRenderer: typeof MarkdownRenderer
    MarkdownPreviewRenderer: typeof MarkdownPreviewRenderer
    renderUntrustedMarkdown: typeof renderUntrustedMarkdown
    renderGithubMarkdown: typeof renderGithubMarkdown
    tablePage: typeof tablePage
    placeDiagram: typeof placeDiagram
  }
  ScopeResolver: typeof ScopeResolver
  /**
   * The sync service, for the end-to-end suite to drive a real device.
   *
   * Connecting, enrolling and syncing all live on the singleton inside the bundle, and the
   * suite pairs the running app with a daemon folder by calling them — there is no other way
   * in from `obsidian eval`, and going round the service through the client would test the
   * server rather than the plugin.
   */

  /** Production transport selection, for native credential/redirect probes. */
  syncTransport: typeof transportOf

  /** Sync's fetch-shaped native transport; network.desktopTransport has a different contract. */
  desktopTransport: typeof syncDesktopTransport
  ObsidianFileSystem: typeof ObsidianFileSystem
  WriteJournal: typeof WriteJournal
  ExternalFileHost: typeof ExternalFileHost
  setGatedAdapterMethod: typeof setGatedAdapterMethod
  ungatedAdapterMethod: typeof ungatedAdapterMethod
  BoundedVaultIo: typeof BoundedVaultIo
  AttachmentStore: typeof AttachmentStore
  tokenSyncProbe(id: string): ReturnType<typeof tokenSyncProbe>
  holdTokenDownload(id: string): ReturnType<typeof holdTokenDownload>
  nativeSyncTransport(): ReturnType<typeof nativeSyncTransportSnapshot>
  mobileTransferMemory: typeof mobileTransferMemory
  /** Lowers the phone's native connect/read timeout for a hung-server test; `null` restores. */
  setNativeSyncTimeout: typeof setNativeSyncTimeoutForTests
  externalFileOperations(): ReturnType<typeof externalFileSnapshot>
  externalRepresentation: {
    SyncEngine: typeof SyncEngine
    RecoveryBarrier: typeof RecoveryBarrier
    pluginRepresentation: typeof pluginRepresentation
    RuntimeFence: typeof RuntimeFence
    scan: typeof scan
  }
  /** Real IndexedDB phase persistence only; synthetic test databases, no filesystem ports. */
  externalState: {
    IndexedDbStateStore: typeof IndexedDbStateStore
    ExternalState: typeof ExternalState
  }
  wipePhonePool(request: PhoneWipeIdentity): ReturnType<typeof wipePhonePool>
  wipePool(request: PhoneWipeIdentity): ReturnType<typeof wipePool>
  verifyPoolWipe(): Promise<void>
  resetSyncTokenState(request: TokenPoolResetRequest): Promise<void>
  captureSyncTokenOwnership(vault: string): Promise<string[]>
  scriptTrust: {
    activate: typeof activateScriptProvenance
    load: typeof scriptForExecution
    confirm: typeof showScriptApproval
    dialog: typeof scriptApprovalDialog
  }
  mountDebugSource: typeof mountDebugSource
  openTraceRun: typeof openTraceRun
  openTraceValue: typeof openTraceValue
  DebuggerService: typeof DebuggerService
  openDebuggerMenuFixture: typeof openDebuggerMenuFixture
  closeDebuggerMenuFixture: typeof closeDebuggerMenuFixture
  openDebuggerReconnectFixture: typeof openDebuggerReconnectFixture
  closeDebuggerReconnectFixture: typeof closeDebuggerReconnectFixture
  debuggerReconnectFixtureState: typeof debuggerReconnectFixtureState
  openDebuggerAccessFixture: typeof openDebuggerAccessFixture
  closeDebuggerAccessFixture: typeof closeDebuggerAccessFixture
  retryDebuggerAccessFixture: typeof retryDebuggerAccessFixture
  openDebuggerGrantsFixture: typeof openDebuggerGrantsFixture
  readAgentTraceTimeline: typeof readAgentTraceTimeline
  requests: {
    service: typeof RequestsService
    openView: typeof openRequestsView
    openTab: typeof openRequestTab
  }
  codeSelectionAdapters: { chat: typeof chatCodeSelection; note: typeof insertCodeSelection }
  ChatService: typeof ChatService
  NodeClientStore: typeof NodeClientStore
  NodeConnection: typeof NodeConnection
  NodeChatPresenter: typeof NodeChatPresenter
  nodePromptAnswerSchema: () => typeof PromptSchema
  NodeService: typeof NodeService
  nodeErrorFixtureState: typeof nodeErrorFixtureState
  AgentsService: typeof AgentsService
  NodePathService: typeof NodePathService
  codeView: typeof codeView
  openNodeRepository: typeof openNodeRepository
  openNodeRepositoryFixture: typeof openNodeRepositoryFixture
  closeNodeRepositoryFixture: typeof closeNodeRepositoryFixture
  nodeRepositoryScreens: typeof NODE_REPOSITORY_SCREENS
  openNodeSessionFixture: typeof openNodeSessionFixture
  openAgentPickerFixture: typeof openAgentPickerFixture
  closeAgentPickerFixture: typeof closeAgentPickerFixture
  openRegularChatFixture: typeof openRegularChatFixture
  closeRegularChatFixture: typeof closeRegularChatFixture
  closeNodeSessionFixture: typeof closeNodeSessionFixture
  nodeSessionCalls: typeof nodeSessionCalls
  NodeDeviceKeyStore: typeof NodeDeviceKeyStore
  nodePairingCrypto: typeof nodePairingCrypto
  pairedLoopbackTransport: typeof pairedLoopbackTransport
  /** The owner's "Give a chat access" action, without its chat picker. */
  giveNodeChatAccess: typeof giveObsidianChatAccess
  ChatStorage: typeof ChatStorage
  /** The words of every chat, for timing a search across them. */
  ChatSearchIndex: typeof ChatSearchIndex
  CommentService: typeof CommentService
  AgentRegistry: typeof AgentRegistry
  nodeToolRunners: typeof nodeToolRunners
  GlobalStore: typeof GlobalStore
  collectTransferEntries: typeof collectTransferEntries
  Log: typeof Log
  Journal: typeof Journal
  TimeEntry: typeof TimeEntry
  TemplateService: typeof TemplateService
  UserTemplate: typeof UserTemplate
  TransactionNoteTemplate: typeof TransactionNoteTemplate
  AbeleConfig: typeof AbeleConfig
  originalNotePlaceHookTypes: typeof originalNotePlaceHookTypes
  /** A synthetic update notice; no installed manifest or local marker is modified. */
  showChangelogOffer: typeof showOffer
  /** The synced secret store: status, lock, unlock — driven live. */
  secrets: typeof secrets
  /** A picture opened to draw on. */
  openImageInk: typeof openImageInk
  previewImage: typeof previewImage
  ScriptService: typeof ScriptService
  SelectionScriptPicker: typeof SelectionScriptPicker
  /** Which versions of the scripts this device vouches for; `reset()` rereads what is stored. */
  ScriptTrust: typeof ScriptTrust
  /** The linter: its report, runs and fixes. */
  LinterService: typeof LinterService
  lintInView: typeof lintInView
  openIssue: typeof openIssue
  ScriptViewService: typeof ScriptViewService
  ScriptRuns: typeof ScriptRuns
  AutomationService: typeof AutomationService
  /** The agent's `screenshot` tool, so a test can take the picture it would take. */
  createScreenshotTool: typeof createScreenshotTool
  captureVisible: typeof captureVisible
  captureScreenshotClone: typeof captureScreenshotClone
  /** The map tools, so a check can run the real request the agent would send. */
  createGeocodeTool: typeof createGeocodeTool
  createPlacesTool: typeof createPlacesTool
  createRouteTool: typeof createRouteTool
  /** The GitHub tools, so a check can call them the way an agent would. */
  createGithubTools: typeof createGithubTools
  OpenAIClient: typeof OpenAIClient
  transcribe: typeof transcribe
  localSpeech: {
    store: typeof speechStore
    files: typeof SPEECH_FILES
    downloadFile: typeof downloadSpeechFile
    openLive: typeof openLiveSpeech
    stop: typeof stopLocalSpeech
  }
  /** The voice card in its own dialog, as a note opens it. */
  dictate: typeof dictate
  requestUrl: typeof requestUrl
  singleHopRequest: typeof singleHopRequest
  connectionApproval: typeof connectionApproval
  GithubClient: typeof GithubClient
  githubEndpoints: typeof endpoints
  /** Every tool an agent could be handed now, MCP servers' included, to call as an agent would. */
  createAgentTools: typeof createAgentTools
  slideImageRenderer: typeof slideImageRenderer
  networkSecurity: {
    normalizeMapBlock: typeof normalizeMapBlock
    reviewKeyDestinations: typeof reviewKeyDestinations
    approveScriptKeyRequest: typeof approveScriptKeyRequest
    networkRequest: typeof networkRequest
    setRequestTransport: typeof setRequestTransport
    buildScriptContext: typeof buildScriptContext
    desktopTransport: typeof desktopTransport
    getDesktopNet: typeof getDesktopNet
  }
  /** The renderer shared by note maps and AbeleMap, for control/layout probes. */
  renderMap: typeof renderMap
  /** Notices with buttons, the sync item and the branch menu, on their own. */
  blockProbes: typeof blockProbes
  /** A vault picture as it goes to a model. */
  prepareImageForApi: typeof prepareImageForApi
  importExternalFile: typeof importExternalFile
  resolveAttachmentsForApi: typeof resolveAttachmentsForApi
  normalizeImageImport: typeof normalizeImageImport
  /** The connections to MCP servers, to fetch a server's tools the way the settings do. */
  McpService: typeof McpService
  githubUsers: typeof githubUsers
  calendars: typeof calendars
  /** Today's exchange rates as the screens read them, so a test can put a fixed table in. */
  exchangeRates: typeof exchangeRates
  createBookTools: typeof createBookTools
  /** The book reader: its open tabs, its cleaning, and the sandbox override for the e2e tier. */
  reader: {
    viewType: string
    views: () => ReturnType<typeof bookViews>
    safety: typeof bookSafety
    hooks: typeof readerTestHooks
    openEpub: typeof openEpub
    /** The fonts folder the reader offers fonts from. */
    fonts: typeof readerFonts
    /** E-ink mode, this device's: its state, and a way to set it and put it back. */
    eink: { state: typeof eink; set: typeof setEink }
    /** Zen mode, this device's: its state, and a way to set it and put it back. */
    zen: { state: typeof zen; set: typeof setZen }
  }
  /** The keyboard diagnostics panel, on or off, without going through the settings. */
  setKeyboardDiagnostics: typeof setKeyboardDiagnostics
  plugin: Plugin
  /**
   * Where an e2e probe parks its result. `obsidian eval` cannot await a promise, so a probe
   * that needs to wait for a leaf or a render stores here and the test polls for it.
   */
  viewProbe: unknown
  /** Native input session retained between script button probes; cleared after each case. */
  scriptButtonInput: { owned: boolean; touching: boolean } | null
  /** The analytics toolkit: sources and analyses, as the tools and scripts reach them. */
  analytics: typeof analytics
  measureGroupResolve(groupPath: string): GroupResolveMeasurement
  /** Sorted member paths of a group, via the same path the scope editor preview uses. */
  groupPreviewPaths(groupPath: string): string[]
  /** Sorted member paths computed independently from the precomputed link index. */
  groupPathsViaLinkIndex(groupPath: string): string[]
  /** Starts a responsiveness probe; poll `responsivenessResult` for the outcome. */
  startResponsivenessProbe(groupPath: string, cpuNow: () => number): void
  responsivenessResult: ResponsivenessSample | null
  /** Builds a note's relation set once, with instrumentation. */
  measureNoteRelations(notePath: string): NoteRelationsMeasurement
  /** Opens a note and samples what its footer costs to render; poll `noteRenderResult`. */
  startNoteRenderProbe(notePath: string, settleMs?: number): void
  noteRenderResult: NoteRenderSample | null
  /** The agents the running plugin resolved, and which one new chats start on. */
  agentsSnapshot(): AgentsSnapshot
  /** The system prompt a chat with no per-chat override would send right now. */
  resolvedSystemPrompt(): Promise<string>
  /** Paths in the live chat history — the list the history modal shows. */
  chatHistoryPaths(): string[]
  /** Opens the icon picker dialog by itself, for the layout probes. */
  openIconPicker(current?: string): void
  /** Opens a write preview without writing any file. */
  openProtocolWrite(): void
  /** Opens the list of keys (Settings → Transfer → Synced keys → All keys), for the layout probes. */
  openSecretsList(): void
  /** Opens Add MCP server with a URL filled in, for the layout probes; nothing is saved. */
  openMcpServer(url?: string): void
  /** Makes two changes as an agent would and opens the rewind dialog over them. */
  openRewind(edit: string, create: string): Promise<unknown>
  /** A chat's rewind log, and an in-memory store for one, to drive the tracker in the app. */
  rewind: {
    ChatRewind: typeof ChatRewind
    memoryStore: typeof memoryStore
    prepareSyncGate(path: string): Promise<void>
  }
  /** A script's form, as `form(fields)` shows it; resolves with the answers, or null. */
  showFormModal: typeof showFormModal
  /** Opens one of the plugin's dialogs by name, for the layout probes; see `openDialog.ts`. */
  openDialog: typeof openDialog
  /** Every name `openDialog` knows. */
  dialogNames(): string[]
  /** The live-preview state field, read by editor-mode probes on desktop and mobile alike. */
  editorLivePreviewField: typeof editorLivePreviewField
  /** Whether Obsidian's note editor can still be borrowed for the note fields. */
  embeddedEditorAvailable(): boolean
  /** The note editor's view inside a note field, found by the field's element. */
  noteFieldView(el: HTMLElement): unknown
  /**
   * The field of the chat composer under `root` (the last one on screen, when there are several):
   * its text, written as typing would, its focus. The same calls for the note editor and for
   * the plain text box that stands in where the editor cannot be borrowed.
   */
  composer(root?: ParentNode): ComposerProbe | null
}

export interface ComposerProbe {
  field: HTMLElement
  get(): string
  set(text: string): void
  focus(): void
  hasFocus(): boolean
  /** The element keys are pressed on: the editor's content, or the text box. */
  keyTarget: HTMLElement
}

function composerProbe(root: ParentNode = document): ComposerProbe | null {
  const fields = Array.from(root.querySelectorAll<HTMLElement>('.abele-chat-input__field'))
  const shown = fields.filter((el) => el.getClientRects().length)
  const field = (shown.length ? shown : fields).at(-1)
  if (!field) return null
  const view = embeddedViews.get(field) as
    | {
        state: { doc: { toString(): string; length: number } }
        dispatch(spec: unknown): void
        focus(): void
        contentDOM: HTMLElement
      }
    | undefined
  if (view) {
    return {
      field,
      get: () => view.state.doc.toString(),
      set: (text) =>
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: text.length },
          scrollIntoView: true,
          userEvent: 'input.type',
        }),
      focus: () => view.focus(),
      hasFocus: () => view.contentDOM.contains(view.contentDOM.ownerDocument.activeElement),
      keyTarget: view.contentDOM,
    }
  }
  const box = field as HTMLTextAreaElement
  return {
    field,
    get: () => box.value,
    set: (text) => {
      box.value = text
      box.dispatchEvent(new Event('input', { bubbles: true }))
    },
    focus: () => box.focus(),
    hasFocus: () => box.ownerDocument.activeElement === box,
    keyTarget: box,
  }
}

export interface AgentsSnapshot {
  defaultAgentId: string
  defaultAgentName: string
  agents: Array<{
    id: string
    name: string
    utility: boolean
    providerId: string
    modelId: string
    promptBlocks: number
    skillsMode: string
    maxDelegateDepth: number
  }>
}

declare global {
  var __abeleTest: AbeleTestApi | undefined
}

/**
 * What the running plugin made of the settings on disk.
 *
 * Migration mutates the in-memory config and only reaches `data.json` on the next settings
 * save, so reading the file proves nothing about what the app is actually using.
 */
function agentsSnapshot(): AgentsSnapshot {
  const registry = AgentRegistry.getInstance()
  const fallback = registry.defaultAgent()

  return {
    defaultAgentId: AbeleConfig.getInstance().ai.defaultAgentId || '',
    defaultAgentName: fallback?.name ?? '',
    agents: registry.list({ includeUtility: true }).map((agent) => ({
      id: agent.id,
      name: agent.name,
      utility: agent.utility,
      providerId: agent.providerId,
      modelId: agent.modelId,
      promptBlocks: agent.prompts.length,
      skillsMode: agent.skillsMode,
      maxDelegateDepth: agent.maxDelegateDepth,
    })),
  }
}

/** Resolves the prompt through the real chat path, overrides and all. */
async function resolvedSystemPrompt(): Promise<string> {
  const service = ChatService.getInstance()
  service.ensureInitialized()
  const session = service.activeSession.value
  if (!session) return ''
  return service.getSystemPrompt(session)
}

/**
 * Resolves a group scope once with instrumentation attached, and reports both the elapsed
 * time and the number of vault API calls it took.
 *
 * Counting calls matters as much as timing them: wall-clock varies with machine and load,
 * whereas "walked the vault file list once per group node" is an unambiguous statement about
 * the algorithm. The counters are installed as temporary wrappers and always restored.
 */
function measureGroupResolve(groupPath: string): GroupResolveMeasurement {
  const { value, counts } = countingVaultCalls(() => {
    const scope = new ScopeResolver()
    scope.addGroup(groupPath)
    const startedAt = performance.now()
    const resolved = scope.resolve()
    return { ms: performance.now() - startedAt, resolved: resolved.size }
  })
  return { ...value, ...counts }
}

/** Runs `work` with the vault calls a group resolution makes counted, and always restored. */
function countingVaultCalls<T>(work: () => T): {
  value: T
  counts: Omit<GroupResolveMeasurement, 'ms' | 'resolved'>
} {
  const { app } = GlobalStore.getInstance()

  const originalGetFiles = app.vault.getFiles
  const originalGetFileCache = app.metadataCache.getFileCache
  const originalGetFirstLinkpathDest = app.metadataCache.getFirstLinkpathDest

  let getFilesCalls = 0
  let fileCacheReads = 0
  let linkResolutions = 0

  app.vault.getFiles = function instrumentedGetFiles(...args: unknown[]) {
    getFilesCalls++
    return (originalGetFiles as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof app.vault.getFiles

  app.metadataCache.getFileCache = function instrumentedGetFileCache(...args: unknown[]) {
    fileCacheReads++
    return originalGetFileCache.apply(this, args)
  } as typeof app.metadataCache.getFileCache

  app.metadataCache.getFirstLinkpathDest = function instrumentedDest(...args: unknown[]) {
    linkResolutions++
    return (originalGetFirstLinkpathDest as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof app.metadataCache.getFirstLinkpathDest

  try {
    const value = work()
    return {
      value,
      counts: {
        getFilesCalls,
        linkResolutions,
        fileCacheReads,
        vaultFiles: originalGetFiles.call(app.vault).length,
      },
    }
  } finally {
    app.vault.getFiles = originalGetFiles
    app.metadataCache.getFileCache = originalGetFileCache
    app.metadataCache.getFirstLinkpathDest = originalGetFirstLinkpathDest
  }
}

/** Member paths of a group as the scope editor's preview computes them. */
function groupPreviewPaths(groupPath: string): string[] {
  return new ScopeResolver().resolveGroupPaths(groupPath)
}

/**
 * Independent reference implementation of group membership, derived from Obsidian's
 * precomputed `resolvedLinks` index instead of by rescanning the vault.
 *
 * This exists so a test can assert the two agree on the real vault BEFORE group resolution
 * is rewritten to work this way. Agreement today is the evidence that switching basis will
 * not change which files the agent may touch.
 */
function groupPathsViaLinkIndex(groupPath: string): string[] {
  const { app } = GlobalStore.getInstance()
  const resolvedLinks = app.metadataCache.resolvedLinks

  // Reverse index: group path -> notes that declare it in their `groups` frontmatter.
  const membersOf = new Map<string, string[]>()
  for (const sourcePath of Object.keys(resolvedLinks)) {
    const file = app.vault.getAbstractFileByPath(sourcePath)
    if (!(file instanceof TFile)) continue
    const groups = app.metadataCache.getFileCache(file)?.frontmatter?.groups
    if (!Array.isArray(groups)) continue

    for (const group of groups) {
      if (typeof group !== 'string') continue
      const match = /\[\[([^\]]+)\]\]/.exec(group)
      if (!match) continue
      const linkpath = match[1].split('|')[0].split('#')[0].trim()
      const dest = app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath)
      if (!dest) continue
      const bucket = membersOf.get(dest.path)
      if (bucket) bucket.push(sourcePath)
      else membersOf.set(dest.path, [sourcePath])
    }
  }

  const result = new Set<string>()
  const walk = (path: string): void => {
    if (result.has(path)) return
    result.add(path)
    for (const member of membersOf.get(path) ?? []) walk(member)
  }
  walk(groupPath)

  // resolveGroup only adds the group note itself when it exists as a file.
  if (!app.vault.getAbstractFileByPath(groupPath)) result.delete(groupPath)

  return [...result].sort()
}

/**
 * Samples main-thread responsiveness across a group resolution.
 *
 * A 16ms interval is the budget for one frame. The longest gap between ticks is therefore
 * the length of time the UI could not respond to typing, scrolling or clicks — which is what
 * "lag on user input" actually means. Results land on `responsivenessResult` rather than
 * being returned, so the CLI can start the probe and poll for the outcome without needing
 * to await a promise across the eval boundary.
 */
function startResponsivenessProbe(groupPath: string, cpuNow: () => number): void {
  window.__abeleTest.responsivenessResult = null

  const gaps: number[] = []
  let previousTick = performance.now()
  let ticks = 0

  const timer = window.setInterval(() => {
    const now = performance.now()
    gaps.push(now - previousTick)
    previousTick = now
    ticks++
  }, 16)

  // Let the ticker establish a baseline, then run the operation and sample past it.
  // The vault calls are counted on the same run, so one resolution answers both questions.
  window.setTimeout(() => {
    const scope = new ScopeResolver()
    scope.addGroup(groupPath)

    const {
      value: { resolved, operationMs, operationCpuMs },
      counts,
    } = countingVaultCalls(() => {
      const startedAt = performance.now()
      const { value: resolved, cpuMs: operationCpuMs } = measureSynchronousCpuWork(
        () => scope.resolve(),
        cpuNow
      )
      return { resolved, operationMs: performance.now() - startedAt, operationCpuMs }
    })

    window.setTimeout(() => {
      window.clearInterval(timer)
      window.__abeleTest.responsivenessResult = {
        longestStallMs: gaps.length ? Math.max(...gaps) : 0,
        operationMs,
        operationCpuMs,
        ticks,
        resolved: resolved.size,
        counts,
      }
    }, 200)
  }, 200)
}

/**
 * Builds a note's relation set once and reports what it cost.
 *
 * Relation gathering walks backlinks and recurses through the group tree, so its cost grows
 * with how densely the vault links into a group's members — a different pressure from scope
 * resolution, and worth measuring separately. A journal note additionally sweeps every
 * markdown file, which `getMarkdownFilesCalls` makes visible.
 *
 * The instance is cleaned up afterwards so its file watchers do not accumulate across runs.
 */
function measureNoteRelations(notePath: string): NoteRelationsMeasurement {
  const { app } = GlobalStore.getInstance()

  const originalGetMarkdownFiles = app.vault.getMarkdownFiles
  const originalGetFileCache = app.metadataCache.getFileCache
  const originalGetFirstLinkpathDest = app.metadataCache.getFirstLinkpathDest

  let getMarkdownFilesCalls = 0
  let fileCacheReads = 0
  let linkResolutions = 0

  app.vault.getMarkdownFiles = function instrumented(...args: unknown[]) {
    getMarkdownFilesCalls++
    return (originalGetMarkdownFiles as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof app.vault.getMarkdownFiles

  app.metadataCache.getFileCache = function instrumented(...args: unknown[]) {
    fileCacheReads++
    return originalGetFileCache.apply(this, args)
  } as typeof app.metadataCache.getFileCache

  app.metadataCache.getFirstLinkpathDest = function instrumented(...args: unknown[]) {
    linkResolutions++
    return (originalGetFirstLinkpathDest as (...a: unknown[]) => unknown).apply(this, args)
  } as typeof app.metadataCache.getFirstLinkpathDest

  let relations: NoteRelations | null = null
  try {
    const startedAt = performance.now()
    relations = new NoteRelations(notePath)
    const ms = performance.now() - startedAt

    const sorted = (map: Map<string, unknown>): string[] => [...map.keys()].sort()

    return {
      ms,
      tasks: sorted(relations.tasks),
      logs: sorted(relations.logs),
      transactions: sorted(relations.transactions),
      timeEntries: sorted(relations.timeEntries),
      notes: sorted(relations.notes),
      getMarkdownFilesCalls,
      fileCacheReads,
      linkResolutions,
      vaultFiles: originalGetMarkdownFiles.call(app.vault).length,
    }
  } finally {
    app.vault.getMarkdownFiles = originalGetMarkdownFiles
    app.metadataCache.getFileCache = originalGetFileCache
    app.metadataCache.getFirstLinkpathDest = originalGetFirstLinkpathDest
    relations?.cleanup()
  }
}

/**
 * Opens a note in the editor and measures what rendering its footer costs.
 *
 * This is the only tier that can see the problem at all: the footer's cost is DOM
 * construction and layout, and the component tier runs on happy-dom, which computes no
 * layout. Gathering the relations is cheap — it is mounting a component per relation that
 * stalls the main thread — so the counts here are the real subject, and the stall follows
 * from them.
 *
 * `settleMs` must outlast the render being measured; a value that is too small reports a
 * partial DOM as if it were the final one.
 */
function startNoteRenderProbe(notePath: string, settleMs = 15_000): void {
  const { app } = GlobalStore.getInstance()

  window.__abeleTest.noteRenderResult = null

  const file = app.vault.getAbstractFileByPath(notePath)
  if (!(file instanceof TFile)) {
    throw new Error(`Not a file: ${notePath}`)
  }

  const gaps: number[] = []
  let previousTick = performance.now()
  let timer: number | null = null

  // Emptying the leaf first is what makes the measurement mean anything. Opening a note
  // that is already open reuses the mounted footer, so the sample would report whatever
  // paging windows a previous run had already scrolled open rather than a fresh render.
  const leaf = app.workspace.getLeaf(false)
  void leaf.setViewState({ type: 'empty' }).then(() => {
    window.setTimeout(() => {
      previousTick = performance.now()
      timer = window.setInterval(() => {
        const now = performance.now()
        gaps.push(now - previousTick)
        previousTick = now
      }, 16)

      void leaf.openFile(file)

      window.setTimeout(() => {
        if (timer) window.clearInterval(timer)

        const count = (selector: string): number => document.querySelectorAll(selector).length
        // One frame is 16ms; anything beyond that is time the UI could not respond.
        const stalls = gaps.map((gap) => gap - 16).filter((gap) => gap > 0)

        window.__abeleTest.noteRenderResult = {
          longestStallMs: stalls.length ? Math.max(...stalls) : 0,
          totalStalledMs: stalls.reduce((sum, gap) => sum + gap, 0),
          footerNodes: count('.abele-footer-view *'),
          noteRows: count('.abele-notes-list__item'),
          logs: count('.abele-log'),
          taskViews: count('.abele-task-view'),
          dateBlocks: count('.abele-timeline__date-block'),
          markdownBlocks: count('.abele-markdown'),
          done: true,
        }
      }, settleMs)
    }, 200)
  })
}

/**
 * The live history, not the copy on disk: migration and every save run against the in-memory
 * settings, so reading `data.json` says nothing about what the app is actually using.
 */
function chatHistoryPaths(): string[] {
  return (AbeleConfig.getInstance().ai.chatHistory || []).map((entry) => entry.path)
}

export function exposeTestApi(plugin: Plugin): void {
  plugin.register(closeDesignCatalogue)
  window.__abeleTest = {
    fileTriggerEntries,
    async removeMediaScanFixtureNote() {
      const disk = vaultDisk(plugin.app.vault)
      const root = 'sample-media-bulk-safety'
      const path = root + '/sample-stale.md'
      if (
        (await disk.read(root + '/sample-fixture.txt')) !== 'abele-media-bulk-fixture-v1' ||
        (await disk.read(path)) !== '![[sample-stale-cover.png]]'
      ) {
        throw new Error('Media scan fixture is not owned')
      }
      await disk.remove(path)
    },
    component: testComponent,
    setTestLocale,
    openDesignCatalogue,
    closeDesignCatalogue,
    syncStartup: () => structuredClone(tokenUi.value?.startupSnapshot() ?? []),
    syncScans: () =>
      [...(tokenUi.value?.runtimes ?? [])].map(([id, runtime]) => ({
        id,
        scans: runtime.scanSnapshot?.().scans ?? [],
        firstSync: runtime.scanSnapshot?.().firstSync ?? null,
        active: runtime.scanSnapshot?.().active.filter((one) => one.operation === 'fs list') ?? [],
      })),
    wipePhonePool: (request) => wipePhonePool(plugin, request),
    wipePool: (request) => wipePool(plugin, request),
    verifyPoolWipe: () => verifyPoolWipe(plugin.app),
    resetSyncTokenState: (request) => resetSyncTokenState(plugin, request),
    captureSyncTokenOwnership: (vault) => captureSyncTokenOwnership(plugin, vault),
    canvasProbe: createCanvasProbe(plugin),
    setKeyboardDiagnostics,
    ScopeResolver,

    syncTransport: transportOf,

    desktopTransport: syncDesktopTransport,
    ObsidianFileSystem,
    WriteJournal,
    externalState: { IndexedDbStateStore, ExternalState },
    ExternalFileHost,
    setGatedAdapterMethod,
    ungatedAdapterMethod,
    BoundedVaultIo,
    AttachmentStore,
    tokenSyncProbe: (id) => {
      const host = (
        plugin as unknown as {
          tokenEngines: {
            live: Map<string, TokenEngineRuntime>
            ui: { runtimes: Map<string, { assertCurrent?: () => void }> }
          }
        }
      ).tokenEngines
      const runtime = host.live.get(id),
        binding = host.ui.runtimes.get(id)
      if (!runtime || !binding?.assertCurrent) throw new Error('Token runtime is not ready')
      return tokenSyncProbe(runtime, () => binding.assertCurrent())
    },
    holdTokenDownload: (id) => {
      const host = (
        plugin as unknown as {
          tokenEngines: {
            live: Map<string, TokenEngineRuntime>
            ui: { runtimes: Map<string, { assertCurrent(): void }> }
          }
        }
      ).tokenEngines
      const runtime = host?.live.get(id),
        binding = host?.ui.runtimes.get(id)
      if (!runtime || !binding) throw new Error('Connection runtime is unavailable')
      return holdTokenDownload(runtime, () => binding.assertCurrent())
    },
    nativeSyncTransport: nativeSyncTransportSnapshot,
    mobileTransferMemory,
    setNativeSyncTimeout: setNativeSyncTimeoutForTests,
    externalFileOperations: externalFileSnapshot,
    externalRepresentation: {
      SyncEngine,
      RecoveryBarrier,
      pluginRepresentation,
      RuntimeFence,
      scan,
    },
    scriptTrust: {
      activate: activateScriptProvenance,
      load: scriptForExecution,
      confirm: showScriptApproval,
      dialog: scriptApprovalDialog,
    },
    mountDebugSource,
    openTraceRun,
    openTraceValue,
    DebuggerService,
    openDebuggerMenuFixture,
    closeDebuggerMenuFixture,
    openDebuggerReconnectFixture,
    closeDebuggerReconnectFixture,
    debuggerReconnectFixtureState,
    openDebuggerAccessFixture,
    closeDebuggerAccessFixture,
    retryDebuggerAccessFixture,
    openDebuggerGrantsFixture,
    readAgentTraceTimeline,
    requests: { service: RequestsService, openView: openRequestsView, openTab: openRequestTab },
    codeSelectionAdapters: { chat: chatCodeSelection, note: insertCodeSelection },
    ChatService,
    NodeClientStore,
    NodeConnection,
    NodeChatPresenter,
    nodePromptAnswerSchema: () => responseSchema(PromptSchema),
    NodeService,
    nodeErrorFixtureState,
    AgentsService,
    NodePathService,
    codeView,
    openNodeRepository,
    openNodeRepositoryFixture,
    closeNodeRepositoryFixture,
    openNodeSessionFixture,
    openAgentPickerFixture,
    closeAgentPickerFixture,
    openRegularChatFixture,
    closeRegularChatFixture,
    closeNodeSessionFixture,
    nodeSessionCalls,
    nodeRepositoryScreens: NODE_REPOSITORY_SCREENS,
    NodeDeviceKeyStore,
    nodePairingCrypto,
    pairedLoopbackTransport,
    giveNodeChatAccess: giveObsidianChatAccess,
    ChatStorage,
    ChatSearchIndex,
    CommentService,
    AgentRegistry,
    nodeToolRunners,
    GlobalStore,
    collectTransferEntries,
    Log,
    Journal,
    TimeEntry,
    TemplateService,
    UserTemplate,
    TransactionNoteTemplate,
    AbeleConfig,
    originalNotePlaceHookTypes,
    secrets,
    openImageInk,
    previewImage,
    ScriptService,
    SelectionScriptPicker,
    ScriptTrust,
    LinterService,
    lintInView,
    openIssue,
    ScriptViewService,
    ScriptRuns,
    AutomationService,
    createScreenshotTool,
    captureVisible,
    captureScreenshotClone,
    createGeocodeTool,
    createPlacesTool,
    createRouteTool,
    createGithubTools,
    OpenAIClient,
    transcribe,
    localSpeech: {
      store: speechStore,
      files: SPEECH_FILES,
      downloadFile: downloadSpeechFile,
      openLive: openLiveSpeech,
      stop: stopLocalSpeech,
    },
    dictate,
    requestUrl,
    singleHopRequest,
    connectionApproval,
    GithubClient,
    githubEndpoints: endpoints,
    createAgentTools,
    slideImageRenderer,
    networkSecurity: {
      normalizeMapBlock,
      reviewKeyDestinations,
      approveScriptKeyRequest,
      networkRequest,
      setRequestTransport,
      buildScriptContext,
      desktopTransport,
      getDesktopNet,
    },
    renderMap,
    blockProbes,
    prepareImageForApi,
    importExternalFile,
    resolveAttachmentsForApi,
    normalizeImageImport,
    McpService,
    githubUsers,
    calendars,
    exchangeRates,
    createBookTools,
    reader: {
      viewType: BOOK_VIEW_TYPE,
      views: () => bookViews(plugin.app),
      safety: bookSafety,
      hooks: readerTestHooks,
      openEpub,
      fonts: readerFonts,
      eink: { state: eink, set: setEink },
      zen: { state: zen, set: setZen },
    },
    plugin,
    viewProbe: null,
    scriptButtonInput: null,
    analytics,
    measureGroupResolve,
    measureNoteRelations,
    groupPreviewPaths,
    groupPathsViaLinkIndex,
    startResponsivenessProbe,
    responsivenessResult: null,
    startNoteRenderProbe,
    noteRenderResult: null,
    agentsSnapshot,
    resolvedSystemPrompt,
    chatHistoryPaths,
    rendering: {
      Component,
      Modal,
      loadPdfJs,
      MarkdownRenderer,
      MarkdownPreviewRenderer,
      renderUntrustedMarkdown,
      renderGithubMarkdown,
      tablePage,
      placeDiagram,
    },
    openIconPicker,
    openProtocolWrite: () =>
      void confirmProtocolWrite({
        path: 'Sample folder/sample-note.md',
        mode: 'replace',
        current: 'Previous sample text',
        content:
          'Sample text sent from another app.\nA second line long enough to wrap on a narrow screen.',
        creates: false,
      }),
    openSecretsList,
    openMcpServer,
    openRewind,
    rewind: {
      ChatRewind,
      memoryStore,
      prepareSyncGate: async (path) => {
        const { vault } = plugin.app
        vaultInstallationEpoch(vault)
        await checkedVaultPort(vault, vaultDisk(vault), {
          ready: () => {},
          effect: (work) => work(),
        }).wait(path)
      },
    },
    showFormModal,
    openDialog,
    dialogNames,
    showChangelogOffer: showOffer,
    editorLivePreviewField,
    embeddedEditorAvailable: () => isEmbeddedEditorAvailable(GlobalStore.getInstance().app),
    noteFieldView: (el: HTMLElement) => embeddedViews.get(el) ?? null,
    composer: composerProbe,
  }
  console.debug('[Abele] test API exposed on window.__abeleTest (development build)')
}

export function removeTestApi(): void {
  delete window.__abeleTest
}
