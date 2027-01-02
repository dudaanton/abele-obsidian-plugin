import { computed, ref, watch, type Ref } from 'vue'
import { Notice, Platform } from 'obsidian'
import { AgentsService } from '@/agents/AgentsService'
import { openAgents } from '@/agents/openAgents'
import { copyFullChatLog } from '@/ai/chatOwnerExport'
import type { ChatService } from '@/ai/ChatService'
import type { ChatSession } from '@/ai/ChatSession'
import { t } from '@/i18n'
import { GlobalStore } from '@/stores/GlobalStore'
import { showOpenChats } from '@/views/OpenChatsView'

interface ChatHeaderActionsOptions {
  session: Ref<ChatSession | null>
  chatService: ChatService
  headerContainer: Ref<HTMLElement | null>
  commentSession: Ref<boolean>
  /** A comment cannot be turned into a chat now, and why. */
  blocked: Ref<boolean>
  blockedTooltip: Ref<string>
  openAsChat: () => Promise<void>
  backToNote: () => Promise<void>
  openFind: () => void
  openNavigation: () => void
  openSetup: () => void
  openHistory: () => void
  openArtifacts: () => void
}

/**
 * What the chat is set up with and the rarer ways out of it, in the header's ⋯ menu. Owns which
 * buttons a narrow header moved into the menu, and the chat a deletion was asked for.
 */
export function useChatHeaderActions(options: ChatHeaderActionsOptions) {
  const {
    session,
    chatService,
    headerContainer,
    commentSession,
    blocked,
    blockedTooltip,
    openAsChat,
    backToNote,
    openFind,
    openNavigation,
    openSetup,
    openHistory,
    openArtifacts,
  } = options
  const phone = Platform.isPhone
  const compactHeader = ref(Platform.isPhone)
  watch(
    headerContainer,
    (header, _previous, cleanup) => {
      if (!header) return
      const update = () => {
        const find = header.querySelector<HTMLElement>('.abele-ai-chat__find')
        compactHeader.value =
          phone ||
          (!!find && header.ownerDocument.defaultView?.getComputedStyle(find).display === 'none')
      }
      const observer = new ResizeObserver(update)
      observer.observe(header)
      update()
      cleanup(() => observer.disconnect())
    },
    { flush: 'post' }
  )
  const headerOverflowActions = computed(() => [
    ...(!Platform.isMobile
      ? [{ id: 'open-chats', label: t('commands.show-open-chats'), icon: 'list-tree' }]
      : []),
    { id: 'rename', label: t('chatTree.rename'), icon: 'pencil' },
    { id: 'history', label: t('streamB.openAChatYouHaveHad.31b24c'), icon: 'history' },
    ...(compactHeader.value
      ? [
          { id: 'find', label: t('streamB.findInThisChat.49be9b'), icon: 'search' },
          { id: 'outline', label: t('streamB.outlineOfThisChat.60a8ef'), icon: 'list-tree' },
        ]
      : []),
    ...(commentSession.value
      ? [
          {
            id: 'promote',
            label: t('streamB.turnThisCommentIntoAnOrdinaryChat.183d06'),
            icon: 'messages-square',
            disabled: blocked.value,
            reason: blockedTooltip.value,
          },
        ]
      : []),
    {
      id: 'setup',
      label: t('streamB.accessToolsAndChatSettings.756b84'),
      icon: 'sliders-horizontal',
    },
    ...(commentSession.value
      ? []
      : [{ id: 'artifacts', label: t('streamB.filesFromThisChat.781223'), icon: 'boxes' }]),
    ...(agentsNeedYou.value
      ? []
      : [{ id: 'agents', label: t('streamB.agents.279b44'), icon: 'activity' }]),
    ...(commentSession.value
      ? []
      : [
          {
            id: 'reload',
            label: t('streamB.reloadFromFile.2aa723'),
            icon: 'refresh-cw',
            section: 'file',
            disabled: !session.value?.currentChatFile.value,
            reason: t('streamB.nothingWrittenYet.9aea7a'),
          },
          { id: 'debug', label: t('streamB.copyDebugData.866a72'), icon: 'bug', section: 'file' },
          {
            id: 'export',
            label: t('chat.copyFullLog'),
            icon: 'copy',
            section: 'file',
            disabled: !session.value?.currentChatFile.value,
            reason: t('streamB.nothingWrittenYet.9aea7a'),
          },
          {
            id: 'delete',
            label: t('streamB.deleteChat.93291d'),
            icon: 'trash-2',
            section: 'danger',
            warning: true,
            disabled: !session.value?.currentChatFile.value,
            reason: t('streamB.nothingWrittenYet.9aea7a'),
          },
        ]),
  ])
  const deleting = ref(false)
  let deletionTarget: { session: ChatSession; path: string } | undefined
  watch(
    [session, () => session.value?.currentChatFile.value?.path],
    () => {
      deleting.value = false
      deletionTarget = undefined
    },
    { flush: 'sync' }
  )
  const deleteChat = async () => {
    const target = deletionTarget
    const confirmed = deleting.value
    deleting.value = false
    deletionTarget = undefined
    const current = session.value
    if (
      confirmed &&
      target?.session === current &&
      current?.currentChatFile.value?.path === target.path
    )
      await chatService.deleteChat(current.id)
  }
  /** Some other conversation waits for an answer from you. */
  const agentsNeedYou = computed(() => {
    const current = session.value
    const path = current?.currentChatFile.value?.path
    return AgentsService.getInstance().rows.value.filter((row) => {
      if (
        row.reference.kind === 'local' &&
        (row.reference.sessionId === current?.id || (!!path && row.reference.path === path))
      )
        return false
      return row.reasons.some((reason) => reason.kind === 'approval' || reason.kind === 'question')
    }).length
  })
  const onHeaderOverflowAction = (id: string) => {
    switch (id) {
      case 'open-chats':
        void showOpenChats(GlobalStore.getInstance().app)
        break
      case 'rename':
        if (chatService.activeTabId.value) {
          chatService.tree.rename(chatService.activeTabId.value)
          chatService.treeRequest.value++
        }
        break
      case 'back':
        void backToNote()
        break
      case 'promote':
        if (!blocked.value) void openAsChat()
        break
      case 'history':
        openHistory()
        break
      case 'find':
        openFind()
        break
      case 'reload':
        void reloadChat()
        break
      case 'debug':
        showDebug()
        break
      case 'export':
        if (session.value) {
          void copyFullChatLog(session.value).then(
            () => new Notice(t('chat.fullLogCopied')),
            () => new Notice(t('chat.fullLogCopyFailed'))
          )
        }
        break
      case 'delete':
        if (session.value?.currentChatFile.value) {
          deletionTarget = {
            session: session.value,
            path: session.value.currentChatFile.value.path,
          }
          deleting.value = true
        }
        break
      case 'outline':
        openNavigation()
        break
      case 'setup':
        openSetup()
        break
      case 'artifacts':
        openArtifacts()
        break
      case 'agents':
        openAgents()
        break
    }
  }

  const reloadChat = async () => {
    const file = session.value?.currentChatFile.value
    if (!file) {
      new Notice(t('streamB.noChatFileToReload.094465'))
      return
    }
    await session.value?.load(file)
    new Notice(t('streamB.chatReloadedFromDisk.131044'))
  }

  const showDebug = async () => {
    if (session.value?.historyIsPaged) await session.value.ensureCompleteHistory()
    const data = JSON.stringify(session.value?.getDebugData() ?? {}, null, 2)
    console.debug('[Abele AI Debug]', data)
    navigator.clipboard.writeText(data).then(
      () => new Notice(t('streamB.debugJsonCopiedToClipboard.24c959')),
      () => new Notice(t('streamB.failedToCopyToClipboard.978a1d'))
    )
  }

  return {
    phone,
    agentsNeedYou,
    deleting,
    deleteChat,
    headerOverflowActions,
    onHeaderOverflowAction,
  }
}
