import { TFile, type App } from 'obsidian'
import { ref, shallowRef } from 'vue'
import { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { NodeService } from '@/node/NodeService'
import { GlobalStore } from '@/stores/GlobalStore'
import { deferRecovery } from '../chatCopy'
import type { ChatReference } from '../ChatPresentationSession'
import { pageOpenChat } from '../chatReadPolicy'
import type { ChatService } from '../ChatService'
import { ChatSession } from '../ChatSession'
import { CommentService } from '../CommentService'
import type { SavedDraft } from '../savedDrafts'
import { TabDrafts, type DraftsHost } from './TabDrafts'

const STORAGE_KEY = 'abele-agent-tabs'

export interface ClosedNodeChat {
  reference: Extract<ChatReference, { kind: 'node-session' }>
  at: number
}
interface TabsState {
  tabs: Array<
    (ChatReference | { kind?: undefined; chatFilePath: string | null }) & { draft?: SavedDraft }
  >
  activeIndex: number
  closedNodes?: ClosedNodeChat[]
  nodeParents?: Record<string, string>
  closedRuns?: string[]
  /** What was typed in a chat that is gone, until another takes it. */
  unsent?: SavedDraft
}

/** The live tabs a saved layout is read from and restored into. */
type LayoutHost = DraftsHost &
  Pick<
    ChatService,
    | 'canCreateTab'
    | 'createTabNow'
    | 'disposed'
    | 'fileLoads'
    | 'getPresentation'
    | 'isRunTab'
    | 'linkNodeSessions'
    | 'mutatePresentation'
    | 'newSession'
    | 'nodeSessions'
  >

/**
 * The tabs of this vault between runs of the app: which chats were open, in what order, and the
 * node chats and runs whose tabs were closed.
 *
 * It owns the restoring of them too. Nothing is saved while that is going on, and a restoration
 * another one overtook publishes nothing.
 */
export class TabLayout {
  tabsRestored = false
  private restoringTabs = false
  /** Moves on when tabs are restored anew or the service goes; a read from before is dropped. */
  restoreGeneration = 0
  private continueRestore: (() => void) | null = null
  readonly closedNodeChats = shallowRef<ClosedNodeChat[]>([])
  readonly nodeParentPaths = shallowRef<Record<string, string>>({})
  readonly closedRunIds = ref<string[]>([])

  readonly drafts: TabDrafts

  constructor(private readonly host: LayoutHost) {
    this.drafts = new TabDrafts(host, () => this.tabsRestored)
  }

  /**
   * Tab layout, read from Obsidian's vault-scoped store. It used to sit in a bare
   * `localStorage` key, which is shared by every vault on the machine — so opening a second
   * vault restored the first one's tabs, pointing at chat files that do not exist there. A
   * layout still under the old key is moved across once and the old key dropped.
   */
  private static read(app: App): TabsState | null {
    try {
      const stored = app.loadLocalStorage(STORAGE_KEY) as TabsState | null
      if (stored != null) return Array.isArray(stored.tabs) ? stored : null

      const legacy = window.localStorage.getItem(STORAGE_KEY)
      if (!legacy) return null

      const migrated = JSON.parse(legacy) as TabsState
      if (!Array.isArray(migrated?.tabs)) return null
      app.saveLocalStorage(STORAGE_KEY, migrated)
      window.localStorage.removeItem(STORAGE_KEY)
      return migrated
    } catch {
      return null
    }
  }

  savedChatPaths(): Set<string> | null {
    const { app } = GlobalStore.getInstance()
    const layout = TabLayout.read(app)
    if (!layout || layout.tabs.some((tab) => !tab || typeof tab !== 'object')) return null
    if (layout.tabs.some((tab) => 'chatFilePath' in tab && !tab.chatFilePath)) return null
    return new Set(
      layout.tabs.flatMap((tab) =>
        'chatFilePath' in tab && tab.chatFilePath ? [tab.chatFilePath] : []
      )
    )
  }

  /** Call after plugin load to restore tabs from previous session */
  async restore(): Promise<void> {
    const firstRestore = !this.tabsRestored
    this.tabsRestored = true
    const generation = ++this.restoreGeneration
    this.continueRestore?.()
    this.continueRestore = null
    this.restoringTabs = false
    this.host.fileLoads.clear()
    const { app } = GlobalStore.getInstance()
    const state = TabLayout.read(app)
    this.closedNodeChats.value = state?.closedNodes ?? []
    this.nodeParentPaths.value = state?.nodeParents ?? {}
    this.closedRunIds.value = state?.closedRuns ?? []
    // Read once: a later restore finds them here already.
    if (firstRestore && state?.unsent) this.drafts.keepUnsentDraft(state.unsent)
    if (!state || state.tabs.some((tab) => !tab || typeof tab !== 'object')) {
      if (this.host.sessions.size === 0)
        this.host.mutatePresentation(() => this.host.createTabNow())
      return
    }

    // Clear any tabs created before restore as one presentation mutation.
    this.host.mutatePresentation(() => {
      for (const session of this.host.sessions.values()) session.destroy()
      this.host.sessions.clear()
      for (const presenter of this.host.nodeSessions.values()) presenter.destroy()
      this.host.nodeSessions.clear()
      this.host.tabOrder.value = []
      this.host.activeTabId.value = null
    })

    this.restoringTabs = true
    try {
      if (!state.tabs?.length) {
        this.host.mutatePresentation(() => this.host.createTabNow())
        return
      }

      const activeIndex = Math.max(0, Math.min(state.activeIndex || 0, state.tabs.length - 1))
      const order = [activeIndex, ...state.tabs.map((_, i) => i).filter((i) => i !== activeIndex)]
      const slots: Array<string | undefined> = []
      const unplaced = new Set(state.tabs.map((tab) => tab.draft).filter((draft) => !!draft))
      const withDraft = (session: ChatSession, draft?: SavedDraft) => {
        if (draft && this.drafts.putBack(session, draft)) unplaced.delete(draft)
      }
      const publish = (index: number, session: ChatSession | NodeChatPresenter) =>
        this.host.mutatePresentation(() => {
          if (
            generation !== this.restoreGeneration ||
            (session instanceof ChatSession && session.isDestroyed)
          )
            return false
          if (!this.host.tabOrder.value.includes(session.id) && !this.host.canCreateTab)
            return false
          slots[index] = session.id
          if (session instanceof NodeChatPresenter)
            this.host.nodeSessions.set(session.id, this.host.linkNodeSessions(session))
          else this.host.sessions.set(session.id, session)
          const restored = slots.filter(
            (id): id is string =>
              !!id && (this.host.sessions.has(id) || this.host.nodeSessions.has(id))
          )
          // Tabs opened while restoration was reading stay after the saved layout.
          this.host.tabOrder.value = [...new Set([...restored, ...this.host.tabOrder.value])]
          // Select once. Background hydration must not steal a later user selection.
          if (!this.host.activeTabId.value) this.host.activeTabId.value = session.id
          if (session instanceof ChatSession)
            CommentService.getInstance().showPresentationNow(
              session,
              this.host.activeTabId.value === session.id
            )
          return true
        })

      for (const index of order) {
        if (index !== activeIndex) {
          // One conversation per turn after the active one is usable, not a chain of parses
          // that delays its first frame. Completion still means every saved tab is hydrated.
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(() => {
              this.continueRestore = null
              resolve()
            }, 0)
            this.continueRestore = () => {
              window.clearTimeout(timer)
              resolve()
            }
          })
        }
        if (generation !== this.restoreGeneration) return
        const tab = state.tabs[index]
        if ('sessionId' in tab) {
          try {
            const presenter = new NodeChatPresenter(
              tab,
              NodeService.getInstance().connection(tab.registrationId)
            )
            if (!publish(index, presenter)) {
              presenter.destroy()
              continue
            }
            // Offline cache restoration must not wait for network admission.
            void presenter
              .load()
              .catch((error: unknown) =>
                console.error('[Abele] Node history could not be loaded', error)
              )
          } catch (error) {
            console.error('[Abele] Node tab could not be restored', error)
          }
          continue
        }
        if (!tab.chatFilePath) {
          const session = this.host.newSession()
          withDraft(session, tab.draft)
          if (!publish(index, session)) session.destroy()
          continue
        }

        const file = app.vault.getAbstractFileByPath(tab.chatFilePath)
        if (!(file instanceof TFile)) continue

        if (!pageOpenChat(file) && (await deferRecovery(app, file))) continue
        let created: ChatSession | null = null
        try {
          const session = await this.host.fileLoads.load(file, () => {
            created = this.host.newSession()
            return created
          })
          if (generation !== this.restoreGeneration) return
          if (session) withDraft(session, tab.draft)
          if (
            session &&
            !publish(index, session) &&
            !session.commentId &&
            !this.host.sessions.has(session.id)
          )
            session.destroy()
        } catch (e) {
          console.error(`[Abele] Failed to restore tab ${tab.chatFilePath}:`, e)
          if (created) {
            const session = created as ChatSession
            this.host.mutatePresentation(() => {
              session.destroy()
              this.host.sessions.delete(session.id)
              this.host.tabOrder.value = this.host.tabOrder.value.filter((id) => id !== session.id)
            })
          }
          if (generation !== this.restoreGeneration) return
        }
      }

      if (!this.host.tabOrder.value.length)
        this.host.mutatePresentation(() => this.host.createTabNow())
      // A chat that is no longer there, or written in already: the words wait in the one in front instead.
      for (const draft of unplaced) this.drafts.keepUnsentDraft(draft)
    } catch (e) {
      console.error('[Abele] Failed to parse saved tabs:', e)
      if (generation === this.restoreGeneration && this.host.sessions.size === 0)
        this.host.mutatePresentation(() => this.host.createTabNow())
    } finally {
      if (generation === this.restoreGeneration) {
        this.restoringTabs = false
        this.host.saveTabs()
      }
    }
  }

  /** Persist current tabs state to localStorage */
  save(): void {
    // An early selection/save must not persist just the hydrated prefix and lose pending tabs.
    if (this.host.disposed || this.restoringTabs) return
    // The tabs of runs are not saved, so they do not count towards the active one's place either.
    const saved = (ids: string[]) => ids.filter((id) => !this.host.isRunTab(id))
    const order = this.host.tabOrder.value
    const active = this.host.activeTabId.value ? order.indexOf(this.host.activeTabId.value) : 0
    const ids = saved(order)
    const drafts = this.drafts.take(ids)
    const unsent = this.drafts.unsent
    const state: TabsState = {
      tabs: ids.map((id, at) => ({
        ...(this.host.getPresentation(id)?.reference ?? {
          kind: 'local-chat' as const,
          chatFilePath: null,
        }),
        ...(drafts[at] ? { draft: drafts[at] } : {}),
      })),
      activeIndex: saved(order.slice(0, Math.max(0, active))).length,
      ...(this.closedNodeChats.value.length
        ? {
            closedNodes: this.closedNodeChats.value.map((chat) => ({
              ...chat,
              reference: { ...chat.reference },
            })),
          }
        : {}),
      ...(Object.keys(this.nodeParentPaths.value).length
        ? { nodeParents: { ...this.nodeParentPaths.value } }
        : {}),
      ...(this.closedRunIds.value.length ? { closedRuns: [...this.closedRunIds.value] } : {}),
      ...(unsent ? { unsent } : {}),
    }
    const { app } = GlobalStore.getInstance()
    try {
      app.saveLocalStorage(STORAGE_KEY, state)
    } catch (error) {
      if (!this.drafts.dropped() && !unsent) throw error
      // The device's store is full: the tabs matter more than what is typed in them.
      console.warn('[Abele chat] drafts could not be kept', error)
      const tabs = state.tabs.map(({ draft: _draft, ...tab }) => tab)
      app.saveLocalStorage(STORAGE_KEY, { ...state, tabs, unsent: undefined })
    }
  }

  /** Stops a restoration in progress, letting it run to its end without publishing. */
  abandonRestore(): void {
    this.restoreGeneration++
    this.continueRestore?.()
    this.continueRestore = null
    this.restoringTabs = false
  }
}
