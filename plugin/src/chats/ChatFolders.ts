import { t } from '@/i18n'
import { computed, shallowRef } from 'vue'
import { TFile, type App, type EventRef } from 'obsidian'
import { AbeleConfig } from '@/services/AbeleConfig'
import type { ChatService } from '@/ai/ChatService'
import type { ToolMode } from '@/ai/types'
import { withFolderAccess, type ChatTreeFolder } from './chatTree'
import { ChatStorage } from '@/ai/ChatStorage'
import { NodeScopeEntriesSchema, type NodeScopeEntry, type NodeScopeChat } from '@/ai/nodeScope'
import { reconcileFolderNodeApprovals, type NodeScopeOwner } from '@/ai/tools/node/owner'
import type { SessionOverrides } from '@/ai/agents/types'
import {
  parseChat,
  parseChatMetadataCooperatively,
  serializeMetadata,
  serializeChat,
} from '@/ai/ChatLog'

const validName = (name: string) =>
  !!name.trim() &&
  !/[\\/:*?"<>|]/.test(name) &&
  !['.', '..'].includes(name) &&
  !name.startsWith('.')

interface FolderRecord {
  id: string
  name: string
  parent: string | null
  order: number
  hidden?: boolean
  access?: Record<string, ToolMode>
  nodeScope?: NodeScopeEntry[]
}
interface Catalog {
  version: 1
  folders: FolderRecord[]
  nodes: Record<string, string | null>
}
const CATALOG_FILE = '_folders.abelechats'
const catalogFrom = (text: string): Catalog => {
  const data = JSON.parse(text) as Catalog
  if (data.version !== 1 || !Array.isArray(data.folders) || !data.nodes)
    throw new Error('Invalid chat folder catalog')
  return data
}

/** Synced logical folders; storage directories never determine placement. */
export class ChatFolders {
  readonly access = shallowRef<Record<string, Record<string, ToolMode>>>({})
  readonly revision = shallowRef(0)
  private catalog: Catalog = { version: 1, folders: [], nodes: {} }
  private membership = new Map<string, string | null | undefined>()
  private metadata = new Map<TFile, { mtime: number; size: number; folder?: string | null }>()
  private events: EventRef[] = []
  private loadedRoot = ''
  private dead = false
  private mutation: Promise<unknown> = Promise.resolve()
  private folderScopeIdentities = new Set<string>()
  private releaseSettings: () => void
  private mutate<T>(action: () => Promise<T>): Promise<T> {
    const result = this.mutation.then(action, action)
    this.mutation = result.catch(() => {})
    return result
  }
  private readonly configuredRoot = () =>
    (AbeleConfig.getInstance().ai?.chatFolder ?? '').replace(/\/?\{\{.*$/, '').replace(/\/$/, '')
  readonly root = computed(() => {
    void this.revision.value
    return this.configuredRoot()
  })
  private readonly initialLoad: Promise<void>
  constructor(
    private app: App,
    private service: ChatService
  ) {
    this.releaseSettings = AbeleConfig.getInstance().onSaved(() => {
      void this.reload()
    })
    for (const event of ['create', 'delete', 'modify', 'rename'] as const)
      this.events.push(
        app.vault.on(event as 'create', (file) => {
          if (file instanceof TFile) this.metadata.delete(file)
          if (file instanceof TFile && file.extension === 'abchat') {
            const entry = ChatStorage.getInstance()
              .getHistory()
              .find((entry) => entry.path === file.path)
            if (entry) entry.treeFolderIndexed = false
          }
          if (file instanceof TFile && (file.extension === 'abchat' || file.name === CATALOG_FILE))
            void this.reload().catch((error) =>
              console.debug('[Abele] Could not reload chat folders', error)
            )
        })
      )
    this.initialLoad = this.reload().catch((error) =>
      console.debug('[Abele] Could not reload chat folders', error)
    )
  }
  async waitForInitialLoad(): Promise<void> {
    let timer: number | undefined
    try {
      await Promise.race([
        this.initialLoad,
        new Promise<void>((resolve) => {
          timer = window.setTimeout(resolve, 1500)
        }),
      ])
    } finally {
      window.clearTimeout(timer)
    }
  }
  private folderPath(id: string | null | undefined, seen = new Set<string>()): string {
    if (!id || seen.has(id)) return ''
    seen.add(id)
    const folder = this.catalog.folders.find((folder) => folder.id === id)
    if (!folder) return ''
    const parent = this.folderPath(folder.parent, seen)
    return parent ? `${parent}/${folder.name}` : folder.name
  }
  pathForMembership(id: string | null | undefined): string {
    void this.revision.value
    return this.folderPath(id)
  }
  get paths(): string[] {
    void this.revision.value
    return [...this.catalog.folders]
      .sort((a, b) => a.order - b.order)
      .map((folder) => this.folderPath(folder.id))
  }
  private record(path: string): FolderRecord | undefined {
    return this.catalog.folders.find((folder) => this.folderPath(folder.id) === path)
  }
  /** The folder at a path, by the id it keeps when another device renames or moves it. */
  private idAt(path: string): string {
    const record = this.record(path)
    if (!record) throw new Error(t('chatTree.folderMissing'))
    return record.id
  }
  private byId(id: string): FolderRecord {
    const record = this.catalog.folders.find((folder) => folder.id === id)
    if (!record) throw new Error(t('chatTree.folderMissing'))
    return record
  }
  private nameTaken(parent: string | null, name: string): boolean {
    return this.catalog.folders.some((other) => other.parent === parent && other.name === name)
  }
  membershipOf(key: string): string | null | undefined {
    void this.revision.value
    if (this.membership.has(key)) return this.membership.get(key)
    const session = this.service.getSessionByFile(key)
    if (session && this.membership.has(session.id)) return this.membership.get(session.id)
    return this.catalog.nodes[key]
  }
  noteFile(file: TFile, folder: string | null | undefined): void {
    ChatStorage.getInstance().noteTreeFolder(file.path, folder)
    const previous = this.membership.get(file.path)
    const session = this.service.getSessionByFile(file.path)
    if (session) this.membership.delete(session.id)
    // Keep an absent placement absent, so saving an unfiled chat does not rewrite its metadata.
    this.membership.set(file.path, folder)
    if (file.stat) this.metadata.set(file, { mtime: file.stat.mtime, size: file.stat.size, folder })
    if (previous !== folder) this.revision.value++
  }
  folderOf(key: string): string {
    return this.folderPath(this.membershipOf(key))
  }
  isHidden(path: string): boolean {
    void this.revision.value
    return this.catalog.folders.some((folder) => {
      const parent = this.folderPath(folder.id)
      return folder.hidden === true && (path === parent || path.startsWith(`${parent}/`))
    })
  }
  setHidden(path: string, hidden: boolean): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      const id = this.idAt(path)
      await this.commit(() => {
        this.byId(id).hidden = hidden
        if (!hidden) this.reveals(this.folderPath(id))
      })
    })
  }
  /** Shows the folder at a path and every folder it is in. */
  private reveals(path: string): void {
    for (const folder of this.catalog.folders) {
      const parent = this.folderPath(folder.id)
      if (path === parent || path.startsWith(`${parent}/`)) folder.hidden = false
    }
  }
  async reveal(key: string): Promise<void> {
    const path = this.folderOf(key)
    if (this.isHidden(path)) await this.setHidden(path, false)
  }
  /** The configured storage root, never a logical folder's directory. */
  path(_folder: string): string {
    if (!this.root.value) throw new Error(t('chatTree.configureFolder'))
    return this.root.value
  }
  /**
   * Makes one change to the catalog as the file holds it at the moment of writing. Reading the
   * chats before it can take a while, and folders another device made meanwhile are in the file by
   * then: written from what was read first, they would be lost on every device. `edit` changes
   * `this.catalog`, and answers false when there is nothing to write.
   */
  private async commit(edit: () => boolean | void): Promise<void> {
    const before = this.catalog
    const storage = ChatStorage.getInstance()
    try {
      await storage.ensureFolder(this.path(''))
      await storage.writeFolderAccess(`${this.root.value}/${CATALOG_FILE}`, (text) => {
        this.catalog = catalogFrom(text ?? JSON.stringify(before))
        return edit() === false && text !== null ? text : JSON.stringify(this.catalog)
      })
    } catch (error) {
      this.catalog = before
      throw error
    }
    this.publish()
  }
  private publish(): void {
    this.access.value = Object.fromEntries(
      this.catalog.folders.map((folder) => [this.folderPath(folder.id), folder.access ?? {}])
    )
    const owners = this.paths.map((path) => this.nodeScopeOwner(path))
    const identities = new Set(owners.map((owner) => owner.nodeScopeIdentity!))
    reconcileFolderNodeApprovals(this.app, [
      ...owners,
      ...[...this.folderScopeIdentities]
        .filter((id) => !identities.has(id))
        .map(
          (id): NodeScopeChat => ({
            nodeScopeIdentity: id,
            overrides: { value: { nodeScope: [] } },
            conversationVersion: { value: 0 },
          })
        ),
    ])
    this.folderScopeIdentities = identities
    this.revision.value++
  }
  reload(): Promise<void> {
    return this.mutate(() => this.load())
  }
  private async load(): Promise<void> {
    if (this.dead) return
    if (this.loadedRoot !== this.root.value) {
      this.catalog = { version: 1, folders: [], nodes: {} }
      this.membership.clear()
      this.loadedRoot = this.root.value
    }
    const file = this.app.vault.getAbstractFileByPath(`${this.root.value}/${CATALOG_FILE}`)
    if (file instanceof TFile) {
      this.catalog = catalogFrom(await ChatStorage.getInstance().readNavigationFile(file))
    }
    const membership = new Map(
      [...this.membership].filter(([key]) => !!this.service.getSession(key))
    )
    const indexed = new Map(
      (await ChatStorage.getInstance().refreshHistory()).map((entry) => [entry.path, entry])
    )
    for (const chat of this.app.vault.getFiles()) {
      if (chat.extension !== 'abchat') continue
      const entry = indexed.get(chat.path)
      if (
        entry?.treeFolderIndexed &&
        entry.mtime === chat.stat.mtime &&
        entry.size === chat.stat.size
      ) {
        membership.set(chat.path, entry.treeFolderId)
        continue
      }
      let cached = this.metadata.get(chat)
      if (!cached || cached.mtime !== chat.stat.mtime || cached.size !== chat.stat.size) {
        const mtime = chat.stat.mtime,
          size = chat.stat.size
        const storage = ChatStorage.getInstance()
        const checkpoint = await storage.navigationCheckpoint(chat)
        if (!checkpoint && storage.deferInventory(chat)) {
          if (this.membership.has(chat.path))
            membership.set(chat.path, this.membership.get(chat.path))
          else if (entry?.treeFolderId !== undefined) membership.set(chat.path, entry.treeFolderId)
          continue
        }
        const metadata =
          checkpoint?.metadata ??
          (await parseChatMetadataCooperatively(await storage.readNavigationFile(chat)))
        if (chat.stat.mtime !== mtime || chat.stat.size !== size) {
          if (this.membership.has(chat.path))
            membership.set(chat.path, this.membership.get(chat.path))
          continue
        }
        if (metadata?.type !== 'abele-chat') continue
        cached = { mtime: chat.stat.mtime, size: chat.stat.size, folder: metadata.treeFolderId }
        this.metadata.set(chat, cached)
      }
      membership.set(chat.path, cached.folder)
    }
    const present = new Set(this.app.vault.getFiles())
    for (const cached of this.metadata.keys())
      if (!present.has(cached)) this.metadata.delete(cached)
    this.membership = membership
    this.publish()
  }
  accessFor(path: string, base: Record<string, ToolMode>) {
    return this.accessForFolder(this.folderOf(path), base)
  }
  nodeScopeForFolder(path: string): NodeScopeEntry[] {
    void this.revision.value
    const parsed = NodeScopeEntriesSchema.safeParse(this.record(path)?.nodeScope ?? [])
    return parsed.success ? parsed.data : []
  }
  nodeScopeIdentity(path: string): string | undefined {
    void this.revision.value
    const record = this.record(path)
    return record ? JSON.stringify(['chat-folder', this.root.value, record.id]) : undefined
  }
  nodeScopesFor(key: string): { identity: string; entries: NodeScopeEntry[]; folder: string }[] {
    return this.nodeScopesForFolder(this.folderOf(key))
  }
  nodeScopesForFolder(
    path: string
  ): { identity: string; entries: NodeScopeEntry[]; folder: string }[] {
    const parts = path.split('/').filter(Boolean)
    return parts.flatMap((_, index) => {
      const folder = parts.slice(0, index + 1).join('/')
      const identity = this.nodeScopeIdentity(folder)
      const entries = this.nodeScopeForFolder(folder)
      return identity && entries.length ? [{ identity, entries, folder }] : []
    })
  }
  setNodeScope(folder: string, entries: NodeScopeEntry[]): Promise<void> {
    const parsed = NodeScopeEntriesSchema.parse(entries)
    const identity = this.nodeScopeIdentity(folder)
    return this.mutate(async () => {
      await this.load()
      const id = this.idAt(folder)
      if (this.nodeScopeIdentity(folder) !== identity) throw new Error(t('chatTree.folderMissing'))
      await this.commit(() => {
        this.byId(id).nodeScope = parsed
      })
    })
  }
  nodeScopeOwner(folder: string): NodeScopeOwner {
    const identity = this.nodeScopeIdentity(folder)
    if (!identity) throw new Error(t('chatTree.folderMissing'))
    const currentPath = () => {
      const path = this.paths.find((path) => this.nodeScopeIdentity(path) === identity)
      if (!identity || path === undefined) throw new Error(t('chatTree.folderMissing'))
      return path
    }
    const readScope = () => this.nodeScopeForFolder(currentPath())
    let pending: SessionOverrides | undefined
    return {
      nodeScopeIdentity: identity,
      conversationVersion: { value: 0 },
      overrides: {
        get value() {
          return pending ?? { nodeScope: readScope() }
        },
      },
      editOverrides: (value) => {
        pending = value
      },
      saveForRelease: async () => {
        await this.setNodeScope(currentPath(), pending?.nodeScope ?? readScope())
        pending = undefined
      },
      ensureDelegationParentId: async () => {
        currentPath()
        return identity
      },
    }
  }
  accessForFolder(path: string, base: Record<string, ToolMode>) {
    const parts = path.split('/').filter(Boolean)
    return withFolderAccess(
      base,
      parts.map(
        (name, index): ChatTreeFolder => ({
          kind: 'folder',
          name,
          path: parts.slice(0, index + 1).join('/'),
          children: [],
          access: this.access.value[parts.slice(0, index + 1).join('/')],
        })
      )
    )
  }
  create(parent: string, name: string): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      if (!validName(name)) throw new Error(t('chatTree.invalidFolder'))
      const parentId = parent ? this.idAt(parent) : null
      await this.commit(() => {
        if (parentId) this.byId(parentId)
        if (this.nameTaken(parentId, name)) throw new Error(t('chatTree.folderExists'))
        this.catalog.folders.push({
          id: crypto.randomUUID(),
          name,
          parent: parentId,
          order: this.catalog.folders.length,
        })
      })
    })
  }
  setAccess(folder: string, modes: Record<string, ToolMode>): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      const id = this.idAt(folder)
      await this.commit(() => {
        const record = this.byId(id)
        record.access = { ...record.access, ...modes }
      })
    })
  }
  move(id: string, folder: string): Promise<void> {
    return this.moveMany([id], folder)
  }
  moveMany(ids: string[], folder: string): Promise<void> {
    const sources = ids.map((id) => ({
      id,
      version: this.service.getSession(id)?.conversationVersion.value,
    }))
    return this.mutate(async () => {
      await this.load()
      const id = folder ? this.idAt(folder) : null
      const nodes: string[] = []
      for (const source of sources) {
        const session = this.service.getSession(source.id)
        if (
          source.version !== undefined &&
          (!session || session.conversationVersion.value !== source.version)
        )
          continue
        if (session) {
          const file = session.currentChatFile.value
          if (file) await this.assignFile(file, id)
          else {
            session.persistence.metadataIntent.noteSetting(
              'treeFolderId',
              this.membershipOf(source.id),
              id
            )
            this.membership.set(source.id, id)
            session.setAccessFolder(id)
          }
        } else {
          const file = this.app.vault.getAbstractFileByPath(source.id)
          if (file instanceof TFile && file.extension === 'abchat') await this.assignFile(file, id)
          else if (source.id.startsWith('node:')) nodes.push(source.id)
        }
      }
      await this.commit(() => {
        if (id) this.reveals(this.folderPath(this.byId(id).id))
        for (const node of nodes) this.catalog.nodes[node] = id
      })
    })
  }
  /** Drops a deleted node chat's placement from the synced catalog. */
  forgetNode(id: string): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      if (!(id in this.catalog.nodes)) return
      await this.commit(() => delete this.catalog.nodes[id])
    })
  }
  private async assignFile(file: TFile, id: string | null): Promise<void> {
    const session = this.service.getSessionByFile(file.path)
    if (session && !session.isDestroyed) {
      // An open chat writes its own placement, so its saved state stays in step with the file
      // instead of meeting an outside edit on its next save.
      session.persistence.metadataIntent.noteSetting(
        'treeFolderId',
        this.membershipOf(file.path),
        id
      )
      this.membership.set(file.path, id)
      session.setAccessFolder(id)
      await session.saveForRelease()
      return
    }
    await ChatStorage.getInstance().transformDiscussion(file, (content) => {
      const parsed = parseChat(content)
      if (!parsed.metadata) throw new Error('Invalid chat metadata')
      if (parsed.metadata.treeFolderId === id) return content
      const metadata = { ...parsed.metadata, treeFolderId: id }
      return parsed.version === 1
        ? serializeChat({ ...parsed, metadata })
        : content + serializeMetadata(metadata, parsed.metadata)
    })
    this.membership.set(file.path, id)
    ChatStorage.getInstance().noteTreeFolder(file.path, id)
    this.metadata.set(file, { mtime: file.stat.mtime, size: file.stat.size, folder: id })
  }
  moveFolder(folder: string, parent: string): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      const record = this.record(folder)
      const target = parent ? this.record(parent) : null
      if (!record || (parent && !target)) throw new Error(t('chatTree.folderMissing'))
      if (parent === folder || parent.startsWith(`${folder}/`))
        throw new Error(t('chatTree.invalidFolder'))
      const parentId = target?.id ?? null
      if (record.parent === parentId) return
      await this.commit(() => {
        const moving = this.byId(record.id)
        if (moving.parent === parentId) return false
        // Another device may have moved the target into this folder meanwhile.
        for (let at = parentId; at; at = this.byId(at).parent)
          if (at === moving.id) throw new Error(t('chatTree.invalidFolder'))
        if (this.nameTaken(parentId, moving.name)) throw new Error(t('chatTree.folderExists'))
        moving.parent = parentId
      })
    })
  }
  rename(folder: string, name: string): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      if (!folder) throw new Error(t('chatTree.renameRoot'))
      if (!validName(name)) throw new Error(t('chatTree.invalidFolder'))
      const id = this.idAt(folder)
      await this.commit(() => {
        const record = this.byId(id)
        if (this.nameTaken(record.parent, name)) throw new Error(t('chatTree.folderExists'))
        record.name = name
      })
    })
  }
  remove(folder: string): Promise<void> {
    return this.mutate(async () => {
      await this.load()
      if (!folder) throw new Error(t('chatTree.deleteRoot'))
      const record = this.record(folder)
      if (!record) return
      for (const [key, id] of this.membership) {
        if (id !== record.id) continue
        const file = this.app.vault.getAbstractFileByPath(key)
        if (file instanceof TFile) await this.assignFile(file, record.parent)
        else this.membership.set(key, record.parent)
      }
      await this.commit(() => {
        const gone = this.catalog.folders.find((folder) => folder.id === record.id)
        if (!gone) return false
        for (const child of this.catalog.folders) {
          if (child.parent !== gone.id) continue
          const original = child.name
          let suffix = 2
          while (
            this.catalog.folders.some(
              (other) =>
                other !== child && other.parent === gone.parent && other.name === child.name
            )
          )
            child.name = `${original} ${suffix++}`
          child.parent = gone.parent
        }
        for (const [key, id] of Object.entries(this.catalog.nodes))
          if (id === gone.id) this.catalog.nodes[key] = gone.parent
        this.catalog.folders = this.catalog.folders.filter((folder) => folder !== gone)
      })
    })
  }
  destroy(): void {
    this.releaseSettings()
    this.dead = true
    for (const event of this.events) this.app.vault.offref(event)
    this.events = []
  }
}
