import { computed, provide, ref, watch, type Ref } from 'vue'
import type { ChatSession } from '@/ai/ChatSession'
import { NodeScopeEntriesSchema, combineNodeScopeEntries } from '@/ai/nodeScope'
import { accessCovers, type NodeAccessRefusal } from '@/ai/tools/node/accessRefusal'
import {
  nodeScopeDisplayNames as nodeScopeNames,
  nodeScopeSentence,
  useNodeScopeNameRefresh,
} from '@/ai/tools/node/scopeNames'
import { pendingNodeAccess } from '@/components/chat/nodeAccessPending'
import { t } from '@/i18n'
import { chatCodePlaces } from '@/node/chatCodePlaces'
import { NODE_CODE_LINK_OPENER } from '@/node/codeLinkContext'
import { NODE_SIDEBAR_VIEW } from '@/node/nodePathNavigation'
import { chatCodeLinkTarget, openChatCodeLink } from '@/node/openChatCodeLink'
import { GlobalStore } from '@/stores/GlobalStore'
import { resolveHostCodeLink } from '@/node/hostCodeLink'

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
        const chat = session.value
        if (chat && resolveHostCodeLink(resource)) {
          void import('@/node/openHostCodeLink')
            .then(({ openHostCodeLink }) => openHostCodeLink(resource, chat))
            .catch((error) => console.debug('[node] Host code link unavailable', error))
          return
        }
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
        canOpen: (resource: string) => {
          const host = resolveHostCodeLink(resource)
          if (host)
            return nodeAccess.value.some(
              (entry) => entry.kind === 'host' && entry.node_id === host.node
            )
          return !!chatCodeLinkTarget(
            resource,
            nodeAccess.value,
            chatCodePlaces(nodeAccess.value, session.value?.overrides?.value?.nodeTarget)
          )
        },
      }
    )
  )
  /** Whether what a refused call lacked has since been given; an old saved refusal the same. */
  const refusalGiven = (r: NodeAccessRefusal): boolean =>
    (r.kind === 'no-access' || r.kind === 'not-approved') && accessCovers(nodeAccess.value, r)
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
   * wanted already chosen; an offline node sends to the Node panel.
   */
  const onNodeAccess = (refusal: NodeAccessRefusal) => {
    if (!session.value) return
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

  return { access, onNodeAccess, refusalGiven }
}
