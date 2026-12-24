import { computed, provide, ref, watch, type Ref } from 'vue'
import { Notice } from 'obsidian'
import type { ChatSession } from '@/ai/ChatSession'
import {
  NodeScopeEntriesSchema,
  combineNodeScopeEntries,
  type NodeScopeEntry,
} from '@/ai/nodeScope'
import { accessCovers, type NodeAccessRefusal } from '@/ai/tools/node/accessRefusal'
import { approveObsidianChatNodeAccess } from '@/ai/tools/node/owner'
import {
  nodeScopeDisplayNames as nodeScopeNames,
  nodeScopeSentence,
  useNodeScopeNameRefresh,
} from '@/ai/tools/node/scopeNames'
import { pendingNodeAccess } from '@/components/chat/nodeAccessPending'
import { t } from '@/i18n'
import { presentUiError } from '@/i18n/streamBErrors'
import { chatCodePlaces } from '@/node/chatCodePlaces'
import { NODE_CODE_LINK_OPENER } from '@/node/codeLinkContext'
import { NODE_SIDEBAR_VIEW } from '@/node/nodePathNavigation'
import { chatCodeLinkTarget, openChatCodeLink } from '@/node/openChatCodeLink'
import { GlobalStore } from '@/stores/GlobalStore'

interface ChatNodeAccessOptions {
  session: Ref<ChatSession | null>
  openSetup: (tab: string) => void
}

/**
 * What this chat may reach, on nodes above all: how the composer says it, which code links in
 * the conversation it opens, and the way through for a call refused for lack of it.
 */
export function useChatNodeAccess({ session, openSetup }: ChatNodeAccessOptions) {
  /**
   * What the agent may reach, for the composer's access button: the whole vault is a glyph alone;
   * places of its own (files, folders, patterns, groups, nodes) are another glyph with their
   * count, and the full list goes into its tooltip.
   */
  const nodeAccess = computed(() => {
    const parsed = NodeScopeEntriesSchema.safeParse(
      session.value?.overrides?.value.nodeScope ?? session.value?.agent.value?.nodeScope ?? []
    )
    return combineNodeScopeEntries([
      ...(parsed.success ? parsed.data : []),
      ...(session.value?.inheritedNodeScopes ?? []).flatMap((source) => source.entries),
    ])
  })
  provide(
    NODE_CODE_LINK_OPENER,
    Object.assign(
      (resource: string) => {
        void openChatCodeLink(
          resource,
          nodeAccess.value,
          chatCodePlaces(nodeAccess.value, session.value?.overrides?.value?.nodeTarget)
        ).catch((error) => console.debug('[node] Code link unavailable', error))
      },
      {
        active: () => nodeAccess.value.length > 0,
        context: () =>
          JSON.stringify([
            nodeAccess.value,
            chatCodePlaces(nodeAccess.value, session.value?.overrides?.value?.nodeTarget),
          ]),
        canOpen: (resource: string) =>
          !!chatCodeLinkTarget(
            resource,
            nodeAccess.value,
            chatCodePlaces(nodeAccess.value, session.value?.overrides?.value?.nodeTarget)
          ),
      }
    )
  )
  /** Nodes whose access was approved here from a refused call's line, in this window's life. */
  const approvedHere = ref<ReadonlySet<string>>(new Set())
  /** Whether what a refused call lacked has since been given: access there, or approval here. */
  const refusalGiven = (r: NodeAccessRefusal): boolean =>
    r.kind === 'no-access'
      ? accessCovers(nodeAccess.value, r)
      : r.kind === 'not-approved'
        ? approvedHere.value.has(r.node_id)
        : false
  /** What a refused call's Approve confirms on this device: the chat's entries on that node. */
  const refusalApproves = (r: NodeAccessRefusal) =>
    r.kind === 'not-approved' ? nodeAccess.value.filter((e) => e.node_id === r.node_id) : []
  /** Each node place said by its names — node, folder, branch — and what may be done there. */
  const nodeSaid = ref<string[]>([])
  const nodeNameRevision = useNodeScopeNameRefresh()
  watch(
    [nodeAccess, nodeNameRevision, session],
    async ([list, , chat], _previous, cleanup) => {
      let stale = false
      cleanup(() => {
        stale = true
      })
      const said = await Promise.all(
        list.map(async (entry) => {
          const said = nodeScopeSentence(await nodeScopeNames(entry), entry.access)
          const source = chat?.inheritedNodeScopes?.find((source) =>
            source.entries.some((value) => JSON.stringify(value) === JSON.stringify(entry))
          )
          return source ? `${said} · ${t('chatTree.fromFolder', { name: source.folder })}` : said
        })
      )
      if (!stale) nodeSaid.value = said
    },
    { immediate: true }
  )
  const access = computed(() => {
    const scope = session.value?.scopeResolver
    const summary = scope?.summary.value ?? ''
    if (!scope) return { label: '', icon: 'vault', code: '' }
    const full = summary === 'Full vault'
    const files = full
      ? summary
      : (scope.entries?.value ?? []).map((entry) => entry.path).join(', ')
    const nodes = nodeSaid.value.slice(0, nodeAccess.value.length)
    const said = [files, ...nodes].filter(Boolean).join(' · ') || t('streamB.noFiles.c219d9')
    const places = (full ? 0 : (scope?.entries?.value.length ?? 0)) + nodes.length
    return {
      mode:
        session.value?.permissionMode?.value === 'confirm-all'
          ? undefined
          : session.value?.permissionMode?.value,
      label: t('streamB.access.0fce24', { v0: String(said) }),
      icon: full && !nodes.length ? 'vault' : 'folder-lock',
      code: full && !nodes.length ? '' : String(places),
    }
  })

  /**
   * A refused node call's way through: access opens this chat's Node access with the place the agent
   * wanted already chosen; a missing local approval is given here at once; an offline node sends
   * to the Node panel.
   */
  const onNodeAccess = (refusal: NodeAccessRefusal, named?: NodeScopeEntry[]) => {
    const s = session.value
    if (!s) return
    if (refusal.kind === 'not-approved') {
      // Only the places the line named before the press: this node's entries, nothing else synced.
      // Access that changed since the line was drawn is looked at again, not approved blind.
      const chosen = refusalApproves(refusal)
      if (!chosen.length || JSON.stringify(named) !== JSON.stringify(chosen))
        return openSetup('scope')
      void approveObsidianChatNodeAccess(s, chosen)
        .then(() => (approvedHere.value = new Set([...approvedHere.value, refusal.node_id])))
        .catch(
          (e: unknown) =>
            new Notice(
              e instanceof Error ? presentUiError(e) : t('streamB.couldNotApproveNodeAccess.da714e')
            )
        )
      return
    }
    if (refusal.kind === 'offline') {
      void revealNodePanel()
      return
    }
    pendingNodeAccess.value = {
      node_id: refusal.node_id,
      project_id: refusal.project_id,
      target: refusal.target,
      access: refusal.access,
    }
    openSetup('scope')
  }

  /** The Node panel in the left sidebar, opened where it already is or made there. */
  const revealNodePanel = async () => {
    const workspace = GlobalStore.getInstance().app.workspace
    const leaf = workspace.getLeavesOfType(NODE_SIDEBAR_VIEW)[0] ?? workspace.getLeftLeaf(false)
    if (!leaf) return
    await leaf.setViewState({ type: NODE_SIDEBAR_VIEW, active: true })
    await workspace.revealLeaf(leaf)
  }

  return { access, onNodeAccess, refusalGiven, refusalApproves }
}
