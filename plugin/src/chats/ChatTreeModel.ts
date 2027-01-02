import {
  computed,
  ref,
  shallowRef,
  watch,
  type WatchStopHandle,
  type Ref,
  type ComputedRef,
} from 'vue'
import { Notice, TFile } from 'obsidian'
import { ChatStorage } from '@/ai/ChatStorage'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { AgentRegistry } from '@/ai/agents/AgentRegistry'
import { DEFAULT_AI_SETTINGS, type ToolMode, type ChatMessage } from '@/ai/types'
import { parseChat, parseChatMetadata, serializeMetadata, serializeChat } from '@/ai/ChatLog'
import { firstQuestion } from '@/ai/chatText'
import { CommentService } from '@/ai/CommentService'
import { t } from '@/i18n'
import { NodeService } from '@/node/NodeService'
import type { ChatReference } from '@/ai/ChatPresentationSession'
import {
  chatsOf,
  type ChatTreeChat,
  type ChatTreeEntry,
  type ChatTreeFolder,
  type ChatTreeSource,
} from './chatTree'

/** A presentation adapter over live sessions and the vault's existing history index. */
export class ChatTreeModel implements ChatTreeSource {
  readonly renaming = ref<{ kind: 'chat' | 'folder'; id: string } | null>(null)
  cancelRename(): void {
    this.renaming.value = null
  }
  readonly activeId
  readonly selectionVersion = ref(0)
  readonly accessFolder = ref<string | null>(null)
  private readonly history = shallowRef(AbeleConfig.getInstance().ai.chatHistory ?? [])
  private readonly parents = shallowRef<Record<string, string>>({})
  private readonly helpers = shallowRef<Array<{ parent: string; chat: ChatTreeChat }>>([])
  private readonly files = new Map<
    string,
    {
      mtime: number
      size: number
      open: boolean
      parent?: string
      title?: string
      agentId?: string
      created?: string
      at?: number
      kind?: 'chat' | 'comment'
      helpers: Array<{ parent: string; chat: ChatTreeChat }>
    }
  >()
  private readonly stops: WatchStopHandle[] = []
  private dead = false
  private generation = 0
  private refreshing: Promise<void> | null = null
  private refreshAgain = false
  private activated = false
  private includeArchive = false
  private selectedRevision = 0
  requestReveal(): void {
    this.selectedRevision = this.service.tabSelectionVersion
    this.selectionVersion.value++
  }
  constructor(readonly service: ChatService) {
    this.activeId = service.activeTabId
    this.selectedRevision = service.tabSelectionVersion
    if (this.selectedRevision > 0) this.selectionVersion.value = 1
    this.stops.push(
      watch(
        this.activeId,
        (id) => {
          if (id && service.tabSelectionVersion !== this.selectedRevision) this.requestReveal()
        },
        { flush: 'sync' }
      )
    )
    this.stops.push(
      watch(service.folders.revision, () => {
        this.refreshInBackground()
      })
    )
    this.stops.push(
      watch(GlobalStore.getInstance().chatLinksVersion, () => {
        this.refreshInBackground()
      })
    )
    this.refreshInBackground()
  }

  private refreshInBackground(): void {
    if (!this.activated) return
    void this.refresh(this.includeArchive).catch((error: unknown) =>
      console.debug('[Abele] Could not refresh chat navigation', error)
    )
  }

  refresh(includeArchive = true): Promise<void> {
    this.includeArchive ||= includeArchive
    this.activated = true
    this.refreshAgain = true
    if (this.refreshing) return this.refreshing
    this.refreshing = Promise.resolve()
      .then(async () => {
        while (this.refreshAgain && !this.dead) {
          this.refreshAgain = false
          await this.readTree()
        }
      })
      .finally(() => {
        this.refreshing = null
      })
    return this.refreshing
  }

  private async readTree(): Promise<void> {
    const generation = ++this.generation
    if (!this.includeArchive) return
    const openPaths = new Set(
      this.service.tabOrder.value.flatMap((id) => {
        const path = this.service.getSession(id)?.currentChatFile.value?.path
        return path ? [path] : []
      })
    )
    const history = (await ChatStorage.getInstance().refreshHistory(openPaths)).map((entry) => ({
      ...entry,
    }))
    const known = new Set(history.map((entry) => entry.path))
    for (const file of await ChatStorage.getInstance().discussionFiles(openPaths))
      if (!known.has(file.path)) history.push({ path: file.path, title: '', created: '' })
    const parents: Record<string, string> = {}
    const helpers: Array<{ parent: string; chat: ChatTreeChat }> = []
    const { app } = GlobalStore.getInstance()
    const present = new Set(history.map((entry) => entry.path))
    for (const path of this.files.keys()) if (!present.has(path)) this.files.delete(path)
    for (const entry of history) {
      if (this.dead || generation !== this.generation) return
      const file = app.vault.getAbstractFileByPath(entry.path)
      if (!(file instanceof TFile)) continue
      let cached = this.files.get(file.path)
      const open = openPaths.has(file.path)
      if (
        !open &&
        (!cached ||
          cached.mtime !== file.stat.mtime ||
          cached.size !== file.stat.size ||
          cached.open)
      ) {
        const storage = ChatStorage.getInstance()
        const committed = await storage.navigationCheckpoint(file)
        if (!committed && storage.deferInventory(file)) continue
        const content = committed ? null : await storage.readNavigationFile(file, true)
        const metadata =
          committed?.metadata ?? (content === null ? null : parseChatMetadata(content))
        const parsed =
          content !== null && (content.includes('"subAgentRun"') || metadata?.kind === 'comment')
            ? parseChat(content)
            : null
        cached = {
          mtime: file.stat.mtime,
          size: file.stat.size,
          open,
          parent: metadata?.anchor?.note,
          title:
            metadata?.title ||
            (metadata?.kind === 'comment' ? firstQuestion(parsed?.messages ?? []) : undefined),
          agentId: metadata?.agentId,
          created: metadata?.created,
          kind: metadata?.kind,
          at: metadata?.kind === 'comment' ? (parsed?.messages.at(-1)?.timestamp ?? 0) : undefined,
          helpers: this.helperChats(
            file.path,
            committed ? [...committed.helpers] : (parsed?.messages ?? [])
          ),
        }
        this.files.set(file.path, cached)
      }
      if (!cached) continue
      cached.open = open
      entry.title = cached.title || entry.title
      entry.agentId = cached.agentId ?? entry.agentId
      entry.created = cached.created ?? entry.created
      entry.lastMessageAt = cached.at || entry.lastMessageAt
      if (cached.parent) parents[entry.path] = cached.parent
      helpers.push(...cached.helpers)
    }
    if (!this.dead && generation === this.generation) {
      this.parents.value = parents
      this.helpers.value = helpers
      this.history.value = [...history]
    }
  }

  private helperChats(parent: string, messages: ChatMessage[]) {
    return messages.flatMap((message): Array<{ parent: string; chat: ChatTreeChat }> => {
      const run = message.subAgentRun
      if (!run) return []
      return [
        {
          parent,
          chat: {
            kind: 'chat',
            id: `run:${run.runId}`,
            title: run.agentName,
            nested: 'helper',
            runStatus: run.status,
            open: true,
            at: message.timestamp,
            children: [],
            state:
              run.status === 'running' ? 'working' : run.status === 'error' ? 'failed' : undefined,
          },
        },
      ]
    })
  }

  private readonly orderTimes = new WeakMap<object, ComputedRef<number | undefined>>()

  private paneOrder(
    messages: Readonly<Ref<ChatMessage[]>>,
    working: Readonly<Ref<boolean>>,
    session?: NonNullable<ReturnType<ChatService['getSession']>>
  ) {
    let order = this.orderTimes.get(messages)
    if (!order) {
      order = computed(() => {
        const running = working.value
        const at = messages.value
          .slice(-24)
          .findLast(
            (message) => message.role === 'user' || (!running && message.role === 'assistant')
          )?.timestamp
        const attention = session?.attention.value
        const waiting = attention?.question?.status === 'waiting' ? attention.question.at : 0
        return (
          Math.max(
            at ?? 0,
            waiting,
            attention?.run?.at ?? 0,
            ...Object.values(attention?.approvals ?? {})
          ) || undefined
        )
      })
      this.orderTimes.set(messages, order)
    }
    return order.value
  }

  readonly root = computed(() => this.buildRoot(false))
  readonly paneRoot = computed(() => this.buildRoot(true))

  private buildRoot(persistent: boolean): ChatTreeEntry[] {
    void this.service.folders.revision.value
    const { app } = GlobalStore.getInstance()
    const root: ChatTreeEntry[] = []
    const indexedTimes = new Map(
      this.history.value.map((entry) => [entry.path, entry.lastMessageAt])
    )
    const timeFor = (path: string, live?: number) => {
      if (live) return live
      const indexed = indexedTimes.get(path)
      if (indexed) return indexed
      const file = app.vault.getAbstractFileByPath(path)
      return file instanceof TFile ? file.stat.mtime : 0
    }
    const folders = new Map<string, ChatTreeFolder>()
    const ensure = (path: string): ChatTreeEntry[] => {
      if (!path) return root
      const known = folders.get(path)
      if (known) return known.children
      const parts = path.split('/')
      const name = parts.pop()!
      const folder: ChatTreeFolder = {
        kind: 'folder',
        name,
        path,
        access: this.service.folders.access.value[path],
        hidden: this.service.folders.isHidden(path),
        children: [],
      }
      folder.canDelete = true
      ensure(parts.join('/')).push(folder)
      folders.set(path, folder)
      return folder.children
    }
    for (const path of this.service.folders.paths) ensure(path)
    const byPath = new Map<string, ChatTreeChat>()
    const entries = new Map<string, { chat: ChatTreeChat; path: string; parent?: string }>()
    const open: Array<{ id: string; title?: string; state?: ChatTreeChat['state'] | 'idle' }> =
      persistent ? this.service.tabOrder.value.map((id) => ({ id })) : this.service.listOpenChats()
    for (const info of open) {
      const session = this.service.getSession(info.id)
      const node = this.service.getNodeSession(info.id)
      const presentation = this.service.getPresentation(info.id)
      if (!presentation) continue
      const path = session?.currentChatFile.value?.path ?? ''
      const chat: ChatTreeChat = {
        kind: 'chat',
        id: info.id,
        foldId: path || info.id,
        title: info.title ?? presentation.label.value,
        open: true,
        state: info.state === 'idle' ? undefined : info.state,
        nested: node ? 'node' : undefined,
        at: timeFor(
          path,
          (persistent
            ? session
              ? this.paneOrder(session.messages, session.isStreaming, session)
              : node?.messages && this.paneOrder(node.messages, node.isStreaming)
            : presentation.messages.value.findLast((message) =>
                ['user', 'assistant', 'tool-call'].includes(message.role)
              )?.timestamp) ?? (!path ? session?.createdAt : undefined)
        ),
        children: [],
      }
      entries.set(chat.id, {
        chat,
        path,
        parent: session?.anchor.value?.note ?? this.service.nodeParentPaths.value[info.id],
      })
      if (path) byPath.set(path, chat)
    }
    for (const entry of this.history.value) {
      if (byPath.has(entry.path) || !(app.vault.getAbstractFileByPath(entry.path) instanceof TFile))
        continue
      const live =
        this.files.get(entry.path)?.kind === 'comment'
          ? CommentService.getInstance().getSessionByFile(entry.path)
          : null
      const state = live?.commentState.value
      const chat: ChatTreeChat = {
        kind: 'chat',
        id: entry.path,
        title:
          live?.chatTitle.value ||
          (live ? firstQuestion(live.messages.value) : '') ||
          entry.title ||
          t('chatTree.discussion'),
        open: false,
        at: timeFor(entry.path, live?.messages.value.at(-1)?.timestamp),
        state:
          state === 'pending'
            ? 'waiting'
            : state === 'busy'
              ? 'working'
              : state === 'error'
                ? 'failed'
                : undefined,
        children: [],
      }
      entries.set(chat.id, { chat, path: entry.path, parent: this.parents.value[entry.path] })
      byPath.set(entry.path, chat)
    }
    for (const closed of this.service.closedNodeChats.value) {
      const id = `node:${closed.reference.registrationId}:${closed.reference.sessionId}`
      if (entries.has(id)) continue
      entries.set(id, {
        chat: {
          kind: 'chat',
          id,
          title: closed.reference.title,
          open: false,
          nested: 'node',
          at: closed.at,
          children: [],
        },
        path: '',
        parent: this.service.nodeParentPaths.value[id],
      })
    }
    const helpers = [...this.helpers.value]
    for (const session of this.service.getAllSessions()) {
      const path = session.currentChatFile.value?.path
      if (path) helpers.push(...this.helperChats(path, session.helperMessages))
    }
    for (const helper of helpers)
      entries.set(helper.chat.id, {
        chat: {
          ...helper.chat,
          open: !this.service.closedRunIds.value.includes(helper.chat.id),
          children: [],
        },
        path: '',
        parent: helper.parent,
      })
    for (const id of this.service.tabOrder.value) {
      const run = this.service.getRun(id)
      if (!run) continue
      const chat: ChatTreeChat = {
        kind: 'chat',
        id,
        title: run.agentName,
        open: true,
        nested: 'helper',
        runStatus: run.status,
        at: Date.parse(run.created) || 0,
        state: run.status === 'running' ? 'working' : run.status === 'error' ? 'failed' : undefined,
        children: [],
      }
      entries.set(id, { chat, path: '', parent: entries.get(id)?.parent ?? run.parentChat })
    }
    for (const entry of entries.values()) {
      const filedNode =
        entry.chat.id.startsWith('node:') &&
        this.service.folders.membershipOf(entry.chat.id) !== undefined
      if (this.service.getNodeSession(entry.chat.id) && !filedNode) {
        const parent = this.service.tabOrder.value.find((id) =>
          this.service.childTabs(id).includes(entry.chat.id)
        )
        const parentChat = parent && entries.get(parent)?.chat
        if (parentChat) {
          entry.chat.nested = 'node'
          parentChat.children!.push(entry.chat)
          continue
        }
      }
      const parent = !filedNode && entry.parent && byPath.get(entry.parent)
      // Guard malformed anchors from forming a cycle in the rendered tree.
      const seen = new Set([entry.path])
      let ancestor = entry.parent
      let cycle = false
      while (ancestor) {
        if (seen.has(ancestor)) {
          cycle = true
          break
        }
        seen.add(ancestor)
        ancestor = this.parents.value[ancestor]
      }
      if (parent && !cycle) {
        entry.chat.nested ??= 'discussion'
        parent.children!.push(entry.chat)
      } else ensure(this.service.folders.folderOf(entry.path || entry.chat.id)).push(entry.chat)
    }
    const sort = (entries: ChatTreeEntry[]) => {
      entries.sort((a, b) =>
        a.kind !== b.kind
          ? a.kind === 'chat'
            ? -1
            : 1
          : a.kind === 'folder' && b.kind === 'folder'
            ? a.name.localeCompare(b.name)
            : (b as ChatTreeChat).at - (a as ChatTreeChat).at ||
              this.service.tabOrder.value.indexOf((b as ChatTreeChat).id) -
                this.service.tabOrder.value.indexOf((a as ChatTreeChat).id)
      )
      for (const entry of entries) if (entry.children) sort(entry.children)
    }
    sort(root)
    return root
  }

  toolFloorFor(folder: string) {
    const modes = { ...(AbeleConfig.getInstance().ai.toolModes ?? DEFAULT_AI_SETTINGS.toolModes) }
    const rank = { off: 0, ask: 1, auto: 2 }
    const registry = AgentRegistry.getInstance()
    const inside = (path: string) => {
      const seen = new Set<string>()
      while (
        !this.service.folders.folderOf(path) &&
        this.parents.value[path]?.endsWith('.abchat') &&
        !seen.has(path)
      ) {
        seen.add(path)
        path = this.parents.value[path]
      }
      const location = this.service.folders.folderOf(path)
      return location === folder || location.startsWith(`${folder}/`)
    }
    const agents = [
      registry.defaultAgent(),
      ...this.service
        .getAllSessions()
        .filter((session) => inside(this.service.folderLocation(session)))
        .map((session) => session.agent.value),
      ...this.history.value
        .filter((entry) => inside(entry.path))
        .map((entry) => (entry.agentId ? registry.get(entry.agentId) : null)),
    ]
    for (const agent of agents)
      for (const [key, mode] of Object.entries(agent?.toolModes ?? {}))
        if (rank[mode] > rank[modes[key] ?? 'off']) modes[key] = mode
    return modes
  }
  readonly floor = computed(() => this.toolFloorFor(this.accessFolder.value ?? ''))

  accessFloorFor(folder: string) {
    const parent = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : ''
    return this.service.folders.accessForFolder(parent, this.toolFloorFor(folder)).modes
  }
  readonly accessFloor = computed(() => this.accessFloorFor(this.accessFolder.value ?? ''))

  private run(action: () => Promise<unknown>): void {
    void action().catch((error: unknown) => {
      console.debug('[Abele] Chat tree action failed', error)
      new Notice(error instanceof Error ? error.message : String(error))
    })
  }
  open(id: string): void {
    if (this.service.tabOrder.value.includes(id)) this.service.switchTab(id)
    else if (id.startsWith('run:'))
      this.run(async () => {
        if (!(await this.service.openRun(id.slice(4)))) throw new Error(t('chatTree.missing'))
      })
    else
      this.run(async () => {
        const node = this.service.closedNodeChats.value.find(
          (chat) => `node:${chat.reference.registrationId}:${chat.reference.sessionId}` === id
        )
        if (node) {
          await this.service.openNodeSession(node.reference)
          return
        }
        const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(id)
        if (file instanceof TFile) await this.service.openChatFile(file)
        else throw new Error(t('chatTree.missing'))
      })
  }
  close(id: string): void {
    this.run(() => this.service.closeTab(id))
  }
  move(id: string, folder: string): void {
    this.run(async () => {
      await this.refresh()
      const entry = chatsOf(this.root.value).find((chat) => chat.id === id)
      const ids = entry ? chatsOf([entry]).map((chat) => chat.id) : [id]
      this.service.folders.path(folder)
      await this.service.folders.moveMany(
        ids.filter(
          (child) => !this.service.isRunTab(child) && (child === id || !child.startsWith('node:'))
        ),
        folder
      )
    })
  }
  newChat(folder: string): void {
    this.run(async () => {
      const id = await this.service.newTab()
      if (id && folder) await this.service.folders.move(id, folder)
    })
  }
  newFolder(parent: string, name: string): void {
    this.run(() => this.service.folders.create(parent, name))
  }
  moveFolder(path: string, parent: string): void {
    this.run(() => this.service.folders.moveFolder(path, parent))
  }
  renameFolder(path: string, name?: string, renaming = this.renaming): void {
    if (name === undefined) {
      renaming.value = { kind: 'folder', id: path }
      return
    }
    renaming.value = null
    if (!name.trim()) return
    this.run(() => this.service.folders.rename(path, name))
  }
  deleteFolder(path: string): void {
    this.run(() => this.service.folders.remove(path))
  }
  isFolderHidden(path: string): boolean {
    return this.service.folders.isHidden(path)
  }
  hideFolder(path: string): void {
    this.run(async () => {
      await this.refresh()
      const folder = this.root.value
        .flatMap(function visit(entry): ChatTreeFolder[] {
          return entry.kind === 'folder' ? [entry, ...entry.children.flatMap(visit)] : []
        })
        .find((entry) => entry.path === path)
      for (const chat of chatsOf(folder?.children ?? []))
        if (chat.open) await this.service.closeTab(chat.id)
      await this.service.folders.setHidden(path, true)
    })
  }
  showFolder(path: string): void {
    this.run(() => this.service.folders.setHidden(path, false))
  }
  folderAccess(path: string): void {
    this.accessFolder.value = path
  }
  private nodeReference(id: string) {
    return (
      this.service.getNodeSession(id)?.reference ??
      this.service.closedNodeChats.value.find(
        (entry) => `node:${entry.reference.registrationId}:${entry.reference.sessionId}` === id
      )?.reference
    )
  }
  private nodeClient(reference: Extract<ChatReference, { kind: 'node-session' }>) {
    const nodes = NodeService.getInstance()
    if (
      !nodes.nodes.value.some(
        (node) => node.id === reference.registrationId && node.expectedNodeId === reference.nodeId
      )
    )
      throw new Error(t('chatTree.missing'))
    return nodes.connection(reference.registrationId).client
  }
  rename(id: string, name?: string, renaming = this.renaming): void {
    if (name === undefined) {
      renaming.value = { kind: 'chat', id }
      return
    }
    renaming.value = null
    const title = name.trim()
    if (!title) return
    this.run(async () => {
      const node = this.nodeReference(id)
      if (node) {
        await this.nodeClient(node).renameSession(node.sessionId, title)
        const presenter = this.service.getNodeSession(id)
        if (presenter) await presenter.refresh()
        this.service.closedNodeChats.value = this.service.closedNodeChats.value.map((entry) =>
          `node:${entry.reference.registrationId}:${entry.reference.sessionId}` === id
            ? { ...entry, reference: { ...entry.reference, title } }
            : entry
        )
        this.service.saveTabs()
        return
      }
      const session = this.service.getSession(id)
      if (session) {
        if (title !== session.titleForRename || !session.manualTitle.value)
          await session.renameChat(title)
      } else {
        const file = GlobalStore.getInstance().app.vault.getAbstractFileByPath(id)
        if (file instanceof TFile) {
          await ChatStorage.getInstance().transformDiscussion(file, (content) => {
            const parsed = parseChat(content)
            if (!parsed.metadata) return content
            const metadata = { ...parsed.metadata, title, manualTitle: true }
            return parsed.version === 1
              ? serializeChat({ ...parsed, metadata })
              : content + serializeMetadata(metadata, parsed.metadata)
          })
          await ChatStorage.getInstance().renameChat(file, title, true)
          const config = AbeleConfig.getInstance()
          const entry = config.ai.chatHistory?.find((entry) => entry.path === file.path)
          if (entry) {
            entry.title = title
            GlobalStore.getInstance().chatLinksVersion.value++
            await config.saveChatIndex()
          }
        }
      }
      await this.refresh()
    })
  }
  delete(id: string): void {
    this.run(async () => {
      const node = this.nodeReference(id)
      if (node) {
        await this.nodeClient(node).deleteSession(node.sessionId)
        await this.service.closeTab(id)
        this.service.closedNodeChats.value = this.service.closedNodeChats.value.filter(
          (entry) => `node:${entry.reference.registrationId}:${entry.reference.sessionId}` !== id
        )
        this.service.nodeParentPaths.value = Object.fromEntries(
          Object.entries(this.service.nodeParentPaths.value).filter(([key]) => key !== id)
        )
        this.service.saveTabs()
        await this.service.folders.forgetNode(id)
        await this.refresh()
        return
      }
      if (this.service.getSession(id)) await this.service.deleteChat(id)
      else await ChatStorage.getInstance().deleteChat(id)
      await this.refresh()
    })
  }
  saveAccess(modes: Record<string, ToolMode>): void {
    const folder = this.accessFolder.value
    if (folder !== null) this.run(() => this.service.folders.setAccess(folder, modes))
  }
  saveAccessFor(folder: string, modes: Record<string, ToolMode>): void {
    this.run(() => this.service.folders.setAccess(folder, modes))
  }
  destroy(): void {
    this.dead = true
    this.generation++
    this.stops.forEach((stop) => stop())
  }
}
