<template>
  <div
    ref="chatRoot"
    class="abele-node-chat"
    :class="{ 'abele-keyboard-open': keyboardOpen }"
    :data-session-id="presenter.reference?.sessionId"
    :data-session-title="presenter.label.value"
  >
    <!-- The regular chat's header: the agent on the left, what is used all the time on the
         right. The chat's name is on its tab. -->
    <div class="abele-ai-chat__header" :class="{ 'abele-ai-chat__header_tree': $slots.navigation }">
      <slot name="lead" />
      <slot name="navigation">
        <div class="abele-agent-selector">
          <Button
            ref="agentPicker"
            class="abele-node-chat__agent"
            :text="agentName"
            trailing-icon="chevron-down"
            aria-haspopup="menu"
            :label="t('streamB.agentStartAChatWithAnother.42d6fb', { v0: String(agentName) })"
            @click="chooseAgent"
          />
        </div>
      </slot>
      <div class="abele-ai-chat__header-actions">
        <AgentsButton />
        <Icon
          icon="plus"
          with-bg
          role="button"
          tabindex="0"
          :aria-label="t('streamB.newChatOrNodeSession.79b072')"
          :tooltip="t('streamB.newChat.db1838')"
          @click="emit('new-chat')"
          @keydown.enter.prevent="emit('new-chat')"
          @keydown.space.prevent="emit('new-chat')"
        />
        <Icon
          icon="more-horizontal"
          with-bg
          role="button"
          tabindex="0"
          :aria-label="t('streamB.moreChatActions.8bc495')"
          :tooltip="t('streamB.moreChatActions.8bc495')"
          @click="openMenu"
          @keydown.enter.prevent="openMenu"
          @keydown.space.prevent="openMenu"
        />
      </div>
    </div>
    <!-- Where the agent works, quietly under the header: the folder and worktree (pressed, moved
         to another), the node in the tooltip, a red dot while the node cannot be reached, and
         the way back to the session that started this one. -->
    <div
      v-if="offline || worktree || live?.parent"
      class="abele-node-chat__place"
      :title="placeTip"
    >
      <span v-if="offline" class="abele-node-chat__offline" role="status" :aria-label="status" />
      <WorktreeChip
        v-if="worktree"
        :folder="folder ?? ''"
        :copy="worktree"
        :disabled="
          !canSwitchWorktree ||
          offline ||
          presenter.isStreaming.value ||
          presenter.queued.value.length > 0 ||
          (!!presenter.nativeSessionId?.value && !canSwitchNative)
        "
        @choose="emit('choose-worktree')"
      />
      <ParentLink
        v-if="live?.parent"
        :title="live.parent.title"
        @open="live.open(live.parent.id)"
      />
    </div>
    <NodeToolPermissions
      :policy="readToolPermissions(presenter.control?.state.value)"
      :reason="presenter.error.value || presenter.connection.error.value"
      :node-id="presenter.reference?.nodeId"
      :node-label="nodeLabel"
      :provider="presenter.provider?.value ?? ''"
    />
    <div
      v-if="
        (presenter.error.value || presenter.connection.error.value) &&
        !permissionRefusal(presenter.error.value || presenter.connection.error.value)
      "
      class="abele-ai-chat__error"
      role="alert"
    >
      <NodeErrorLine
        :error="presenter.error.value || presenter.connection.error.value"
        :refresh="() => presenter.load()"
      />
    </div>
    <div v-show="!expanded" ref="scroller" class="abele-ai-chat__messages" @scroll="onScroll">
      <!-- A long session shows its end; what came before is read from the node as you scroll up. -->
      <div
        v-if="presenter.hasOlder?.value"
        class="abele-node-chat__older"
        role="status"
        :aria-busy="presenter.olderState?.value === 'loading'"
      >
        <template v-if="presenter.olderState?.value === 'failed'">
          <span
            :aria-label="
              presenter.olderError?.value
                ? t('streamB.couldNotReadEarlierMessages.fff300', {
                    v0: String(presenter.olderError.value),
                  })
                : undefined
            "
            >{{ t('streamB.couldNotReadEarlierMessages.5f0162') }}</span
          >
          <Button :text="t('streamB.tryAgain.d8b839')" @click="loadOlder" />
        </template>
        <span v-else>{{ t('streamB.loadingEarlierMessages.b8507b') }}</span>
      </div>
      <NodeDebugActions
        v-if="presenter.reference"
        :presenter="presenter"
        :before="presentation.messages[0]?.timestamp ?? Infinity"
      />
      <template v-for="(segment, index) in segments" :key="segment.switch?.seq ?? index">
        <WorktreeSwitchLine
          v-if="segment.switch"
          :branch="segment.switch.branch"
          :by="segment.switch.by"
        />
        <NodeMessageTree
          :messages="segment.messages"
          :target="segment.target"
          :children="presenter.projection.value.children || {}"
          :queue-states="presentation.states"
          :offline="offline"
          :tool-prompts="presenter.projection.value.toolPrompts"
          :prompt-diffs="presenter.projection.value.promptDiffs"
          :history-for="presenter.historyState?.bind(presenter)"
          :open-resource="resourceOpener(segment.target)"
          can-reply
          @cancel="presenter.cancelInput($event)"
          @retry="retry"
          @history-action="historyAction"
          @reply="(to) => chatInput?.quote(to)"
          @show-reply="showReply"
          @open-session="(id) => presenter.openSession?.(id)"
        >
          <template #after-message="{ message }">
            <NodeDebugActions
              v-if="presenter.reference"
              :presenter="presenter"
              :after="message.timestamp"
              :before="
                presentation.messages[
                  presentation.messages.findIndex((m) => m.id === message.id) + 1
                ]?.timestamp ?? Infinity
              "
            />
          </template>
        </NodeMessageTree>
      </template>
      <NodeDebuggerAccess
        v-if="presenter.reference && presenter.nodeDescription?.value"
        :presenter="presenter"
      />
      <NodePermissionCard
        v-for="prompt in standalonePrompts"
        :key="prompt.prompt_id"
        :prompt="prompt"
        :location="
          worktree
            ? [folder, worktree.kind === 'project' ? '' : worktree.branch]
                .filter(Boolean)
                .join(' · ')
            : folder
        "
        :allow-label="!presenter.provider?.value || presenter.provider.value === 'fake'"
        :disabled="offline"
        :answer-state="presenter.answers?.value[prompt.prompt_id]"
        :diffs="presenter.projection.value.promptDiffs?.[prompt.prompt_id]"
        @stop="presenter.stopFromApproval(prompt)"
        @answer="
          (choice, value) =>
            value === undefined
              ? presenter.answer(prompt, choice)
              : presenter.answer(prompt, choice, value)
        "
      />
      <NodeQuestionnaire
        v-for="prompt in questionnaires"
        :key="prompt.prompt_id"
        :prompt="prompt"
        :disabled="offline"
        :busy="answeringQuestion === prompt.prompt_id"
        :error="questionError[prompt.prompt_id]"
        @answer="(answers) => answerQuestionnaire(prompt, answers)"
      />
      <div
        v-if="working"
        class="abele-ai-chat__typing"
        role="status"
        :aria-label="t('streamB.reapply.49bf5144e2')"
      >
        <span class="abele-ai-chat__typing-dot" />
        <span class="abele-ai-chat__typing-dot" />
        <span class="abele-ai-chat__typing-dot" />
      </div>
      <div
        v-for="rejected in presenter.rejected.value"
        :key="rejected.id"
        class="abele-ai-chat__error"
        role="alert"
      >
        {{ t('streamB.reapply.1eca68d7d7') }} {{ rejected.text }} ·
        <NodeErrorLine :error="rejected.error" original :refresh="() => presenter.load()" />
      </div>
    </div>
    <ChatScrollDown
      v-if="
        showScrollDown &&
        !expanded &&
        !presenter.projection.value.prompts.some((prompt) => prompt.state === 'pending') &&
        !questionnaires.length
      "
      @jump="jumpToLatest"
    />
    <MetaLine
      v-if="presenter.draftNotice?.value && presenter.draft.value.text"
      class="abele-node-chat__draft-note"
      role="status"
      :facts="[{ key: '0', value: presentUiField(presenter.draftNotice, 'value') }]"
    />
    <!-- What a long-lived session keeps going between its answers, over the composer. -->
    <BackgroundTasks
      v-if="live && !expanded"
      :tasks="live.background"
      :sessions="live.children"
      :can-stop="!!live.stopTask"
      @stop="(id) => live?.stopTask?.(id)"
      @open="(id) => live?.open(id)"
    />
    <input
      ref="attachmentInput"
      type="file"
      hidden
      :aria-label="t('streamB.attachAFile.21298c')"
      @change="attachFile"
    />
    <AiChatInput
      ref="chatInput"
      :key="presenter.id"
      v-model:expanded="expanded"
      :conversation-draft="presenter.draft.value"
      :draft-home="draftHome"
      send-clearing="owner"
      :send-label="
        presenter.draftNotice?.value ? t('streamB.sendAgain.feead9') : t('streamB.send.f6f468')
      "
      :is-streaming="working"
      :is-busy="sending || attaching"
      :text-only="true"
      :slash-extra="slashItems"
      :can-continue="false"
      token-display=""
      scope-label=""
      @send="send"
      @abort="stopTurn"
      @command="onCommand"
      @show-reply="showReply"
      @focus="onInputFocus"
    >
      <template #attach>
        <Icon
          icon="paperclip"
          :label="t('streamB.attachAFile.21298c')"
          :tooltip="t('streamB.nodeAttachTextFile')"
          :disabled="attaching || sending"
          @click="!attaching && !sending && attachmentInput?.click()"
        />
      </template>
      <template #settings>
        <Icon
          v-if="$slots.navigation"
          ref="agentPicker"
          class="abele-node-chat__agent"
          icon="bot"
          :text-right="phone ? undefined : agentName"
          :label="t('streamB.agentStartAChatWithAnother.42d6fb', { v0: String(agentName) })"
          @click="chooseAgent"
        />
        <SessionSettings
          v-if="live"
          ref="settingsControl"
          :live="live"
          :busy="working"
          @compact="compactOpen = true"
        />
      </template>
    </AiChatInput>
    <CompactModal
      v-if="compactOpen && live"
      :context="live.context"
      :focus="compactFocus"
      :continuation="presenter.control?.state.value?.settings.continuation_text"
      :continues="presenter.control?.state.value?.settings.continue_after_compaction"
      @close="compactOpen = false"
      @compact="
        (focus, then) => {
          compactOpen = false
          live?.compact(focus, then)
        }
      "
    />
    <RenameModal
      v-if="renameOpen"
      :title="presenter.label.value"
      @close="renameOpen = false"
      @rename="
        (title) => {
          renameOpen = false
          live ? live.rename(title) : void presenter.control?.rename(title)
        }
      "
    />
    <ConfirmModal
      v-if="stopOpen && live"
      :title="t('streamB.stopTheSession.efff95')"
      :message="stopSaid"
      :confirm-text="t('streamB.stop.cae7d5')"
      :confirm-tooltip="t('streamB.stopTheAnswerWhatRunsInThe.ee84a5')"
      :cancel-tooltip="t('streamB.keepTheSessionRunning.bc0329')"
      @close="stopOpen = false"
      @confirm="
        () => {
          stopOpen = false
          live?.stop()
        }
      "
    />
  </div>
  <GalleryViewer
    v-if="nodeGallery"
    :images="nodeGallery.images"
    :start-index="nodeGallery.index"
    gallery-file-path=""
    @close="nodeGallery = null"
  />
</template>
<script setup lang="ts">
import GalleryViewer from './GalleryViewer.vue'
import type { ViewerImage } from '@/helpers/viewerImage'
import { nodeChatImages, nodeImageKey } from '@/node/nodeChatImages'
import { isNodeImagePath } from '@/node/nodeImagePreview'
import { NodePathService } from '@/node/NodePathService'
import { useSeenChatResult } from './chatTree/useSeenChatResult'
import { GlobalStore } from '@/stores/GlobalStore'
import { showOpenChats } from '@/views/OpenChatsView'
import { assistantCompletion } from '@/chats/ChatActivity'
import { nodeErrorNotice } from '@/node/errorNotice'
import { CHAT_IMAGE_GALLERY } from '@/composables/useChatImageGallery'
import { chatScrollDownVisibility } from '@/composables/chatScrollDownVisibility'
import NodeQuestionnaire from './NodeQuestionnaire.vue'
import { provide } from 'vue'
import { obsidianConversationPresentation } from '@/node/obsidianConversationPresentation'
import type { Prompt, QuestionnaireAnswer } from '@abele/node-client'
import NodeErrorLine from './nodeWork/NodeErrorLine.vue'
import { NODE_ERROR_CONTEXT } from '@/node/errorContext'
import { presentUiField, presentUiError } from '@/i18n/streamBErrors'
import { streamBCount } from '@/i18n/streamBCounts'
import { t } from '@/i18n'
import { computed, nextTick, ref, watch, onUnmounted } from 'vue'
import { setIcon, setTooltip, Menu, Notice, Platform } from 'obsidian'
import type { NodeChatPresenter } from '@/node/NodeChatPresenter'
import { nodeQueueView } from '@/node/presentation'
import { agentChoices, providerLabel, type AgentChoice } from '@/node/providers'
import NodeToolPermissions from './NodeToolPermissions.vue'
import { readToolPermissions, permissionRefusal } from '@/node/toolPermissions'
import { nodeAgentOwnerMode } from '@/node/nodeAgentTools'
import { openNodeAgentSettings } from '@/node/openNodeAgentSettings'
import { nodeAttachmentText } from '@/node/nodeChatAttachments'
import type { NodeHistoryAction } from '@/node/NodeChatHistory'
import NodeChatHistoryDialog from './NodeChatHistoryDialog.vue'
import { openComponentDialog } from '@/modal/componentDialog'
import { NodeService } from '@/node/NodeService'
import { openNodePanel } from '@/node/openSession'
import { openNodeFiles } from '@/node/openFiles'
import NodeMessageTree from './NodeMessageTree.vue'
import NodePermissionCard from './NodePermissionCard.vue'
import AiChatInput from './AiChatInput.vue'
import ChatScrollDown from './chat/ChatScrollDown.vue'
import type { ChatReplyTo } from '@/ai/types'
import { flashMessagePassage } from '@/ai/messageComments'
import Icon from './obsidian/Icon.vue'
import AgentsButton from './AgentsButton.vue'
import Button from './obsidian/Button.vue'
import MetaLine from './obsidian/MetaLine.vue'
import NodeDebugActions from '@/debugger/NodeDebugActions.vue'
import NodeDebuggerAccess from '@/debugger/NodeDebuggerAccess.vue'
import { attachNodeProgram, openNodeDebugger, startNodeProgram } from '@/debugger/register'
import { useChatKeyboardGap } from '@/composables/useChatKeyboardGap'
import WorktreeChip from './nodeWork/WorktreeChip.vue'
import BackgroundTasks from './nodeSession/BackgroundTasks.vue'
import SessionSettings from './nodeSession/SessionSettings.vue'
import CompactModal from './nodeSession/CompactModal.vue'
import RenameModal from './nodeSession/RenameModal.vue'
import ParentLink from './nodeSession/ParentLink.vue'
import ConfirmModal from './obsidian/ConfirmModal.vue'
import type { SlashItem } from './ChatSlashSuggest.vue'
import WorktreeSwitchLine from './nodeWork/WorktreeSwitchLine.vue'
import {
  bindPathTarget,
  nodeChatSegments,
  nodeChatSwitches,
  type NodeChatSwitch,
} from '@/node/nodePathChat'
import type { PathTarget } from '@/node/NodePathModel'
import { nodeChatResource, nodeChatRoot } from '@/node/nodeChatPlace'
import type { CopySummary } from './nodeWork/types'
const props = withDefaults(
  defineProps<{
    presenter: NodeChatPresenter
    worktree?: CopySummary
    folder?: string
    canSwitchWorktree?: boolean
    renameInTree?: () => void
    canSwitchNative?: boolean
    currentTarget?: PathTarget
    switches?: NodeChatSwitch[]
    openNodeResource?: (path: string, target?: PathTarget) => void
  }>(),
  {
    worktree: undefined,
    folder: undefined,
    canSwitchWorktree: false,
    renameInTree: undefined,
    canSwitchNative: false,
    currentTarget: undefined,
    switches: () => [],
    openNodeResource: undefined,
  }
)
provide(NODE_ERROR_CONTEXT, {
  get registrationId() {
    return props.presenter.reference?.registrationId
  },
  get target() {
    return props.currentTarget
  },
  refresh: () => props.presenter.load(),
})
const emit = defineEmits<{
  (e: 'new-chat'): void
  (e: 'choose-worktree'): void
  /** Another agent was chosen in the header: a new chat with it, at the same place. */
  (e: 'start-with', choice: AgentChoice): void
}>()
// The presenter owns resource identities; this thin view supplies Obsidian's dialog adapter.
const stopFiles = props.presenter.setFilesOpener?.((model, path, range) =>
  openNodeFiles(model, props.presenter.connection, path, range)
)
onUnmounted(() => stopFiles?.())
const labels = {
  offline: t('streamB.offline.a17947'),
  queued: t('streamB.queued.661ff4'),
  accepted: t('streamB.accepted.a00fb0'),
  running: t('streamB.running.f4ccae'),
  'needs-attention': t('streamB.needsAttention.c1ebc7'),
  idle: t('streamB.connectedIdle.6dc24f'),
}
const status = computed(() =>
  props.presenter.connection.state.value === 'connecting'
    ? t('streamB.connecting.72021e')
    : labels[props.presenter.state.value]
)
/** The node this chat runs on, by the name it was paired under. */
const nodeLabel = computed(() => {
  try {
    return (
      NodeService.getInstance().nodes.value.find(
        (n) => n.id === props.presenter.reference.registrationId
      )?.label ?? t('streamB.node.e93372')
    )
  } catch {
    // Node connections did not load: the chat still says it runs on a node.
    return t('streamB.node.e93372')
  }
})
const placeTip = computed(() =>
  t('streamB.on.9d0cd0', { v0: String(nodeLabel.value), v1: String(status.value) })
)
const sessionAgent = () =>
  (props.presenter.projection.value.session as { agent?: string } | undefined)?.agent
/** The agent this chat runs, by the name people know it: an ACP agent by its own. */
const agentName = computed(() => {
  const provider = props.presenter.provider?.value ?? ''
  const agent = sessionAgent()
  if (provider === 'acp' && agent)
    return (
      agentChoices(props.presenter.providerReports?.value ?? []).find((c) => c.agent === agent)
        ?.label ?? agent
    )
  return providerLabel(provider)
})
/** The agents of this node, this one checked; another starts a new chat with it here. */
const phone = Platform.isPhone
const agentPicker = ref<InstanceType<typeof Button> | InstanceType<typeof Icon> | null>(null)
const chooseAgent = () => {
  const button = agentPicker.value?.$el as HTMLElement | undefined
  if (!button) return
  const menu = new Menu()
  const provider = props.presenter.provider?.value
  const agent = sessionAgent() ?? ''
  for (const choice of agentChoices(props.presenter.providerReports?.value ?? [])) {
    const current = choice.provider === provider && (choice.agent ?? '') === agent
    const blocked =
      !choice.unavailable &&
      !!choice.permissionNote &&
      nodeAgentOwnerMode(props.presenter.reference.nodeId, choice.provider) !== 'allow-all'
    menu.addItem((i) => {
      i.setTitle(choice.label).setChecked(current).setDisabled(!!choice.unavailable)
      if (blocked) {
        const title = createFragment()
        title.append(choice.label + ' ')
        const warning = createSpan()
        warning.className = 'abele-node-provider-blocked'
        warning.setAttribute('aria-label', choice.permissionNote ?? '')
        setIcon(warning, 'alert-circle')
        setTooltip(warning, choice.permissionNote ?? '')
        title.append(warning)
        i.setTitle(title)
      }
      i.onClick(() => {
        if (blocked)
          void openNodeAgentSettings(
            props.presenter.reference.nodeId,
            nodeLabel.value,
            choice.provider
          )
        else if (!current) emit('start-with', choice)
      })
    })
  }
  const rect = button.getBoundingClientRect()
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, button?.ownerDocument)
}
const offline = computed(() => props.presenter.connection.state.value !== 'connected')
provide(obsidianConversationPresentation, {
  client: props.presenter.connection.client,
  revision: computed(() => props.presenter.projection.value),
})
const standalonePrompts = computed(() => {
  const projection = props.presenter.projection.value
  const nested = new Set(
    Object.values(projection.toolPrompts ?? {})
      .flat()
      .map((p) => p.prompt_id)
  )
  return projection.prompts.filter((p) => p.kind !== 'questionnaire' && !nested.has(p.prompt_id))
})
const questionnaires = computed(() =>
  [
    ...new Map(
      [
        ...(props.presenter.connection.obsidian?.questionnaires.value ?? []),
        ...props.presenter.projection.value.prompts,
      ].map((prompt) => [prompt.prompt_id, prompt])
    ).values(),
  ].filter((prompt) => prompt.kind === 'questionnaire' && prompt.state === 'pending')
)
const answeringQuestion = ref('')
const questionError = ref<Record<string, string>>({})
async function answerQuestionnaire(prompt: Prompt, answers: QuestionnaireAnswer[] | null) {
  if (offline.value || answeringQuestion.value) return
  answeringQuestion.value = prompt.prompt_id
  delete questionError.value[prompt.prompt_id]
  try {
    await props.presenter.connection.client.answerQuestionnaire(prompt, answers)
    await props.presenter.connection.obsidian?.refreshQuestionnaires()
    await props.presenter.refresh()
  } catch (error) {
    questionError.value[prompt.prompt_id] = error instanceof Error ? error.message : String(error)
  } finally {
    answeringQuestion.value = ''
  }
}
/** A long-lived session: how it runs, what it keeps running; null for any other. */
const live = computed(() => props.presenter.live?.value ?? null)
/** Something runs now that Stop ends: an answer, a turn the session woke for, a compaction. */
const working = computed(
  () =>
    !offline.value &&
    (!!props.presenter.projection.value.activeRuns?.length || !!live.value?.compacting)
)
const stopTurn = () => {
  if (offline.value) return
  for (const run of props.presenter.projection.value.activeRuns ?? [])
    void props.presenter.interrupt(run)
}
const compactOpen = ref(false),
  compactFocus = ref(''),
  renameOpen = ref(false),
  stopOpen = ref(false)
const settingsControl = ref<{ open: (event?: MouseEvent) => void } | null>(null)
/**
 * After «/»: the session's own commands, then what the agent itself takes — its commands and
 * skills, as it last reported them. One of the agent's goes to it as the message; a name the
 * session already answers itself (`compact`, `model`…) stays the session's.
 */
const slashItems = computed<SlashItem[] | undefined>(() => {
  const own: SlashItem[] = (live.value?.commands ?? []).map((c) => ({
    kind: c.kind,
    name: c.name,
    title: `/${c.name}`,
    description: c.description,
  }))
  const taken = new Set(own.map((c) => c.name))
  const agent: SlashItem[] = (props.presenter.agentCommands?.value ?? [])
    .filter((c) => !taken.has(c.name))
    .map((c) => ({
      kind: c.source === 'skill' ? 'skill' : 'agent',
      name: c.name,
      title: c.input_hint ? `/${c.name} ${c.input_hint}` : `/${c.name}`,
      description: c.description ?? '',
    }))
  const all = [...own, ...agent]
  return all.length ? all : undefined
})
/** What stopping the session ends, named. */
const stopSaid = computed(() => {
  const n = live.value?.background.length ?? 0
  const tasks = n
    ? t('streamB.runningInTheBackground.9c70fa', {
        v0: String(n === 1 ? t('streamB.theTask.fd27a4') : streamBCount(n, 'task')),
      })
    : ''
  return t('streamB.thisStopsTheAnswerAndTheSession.a76301', { v0: String(tasks) })
})
/** A session command chosen after «/», or typed with its words. */
const onCommand = (command: string) => {
  const [name, ...rest] = command.slice(1).split(/\s+/)
  const words = rest.join(' ').trim()
  if (name === 'compact') {
    compactFocus.value = words
    compactOpen.value = true
  } else if (name === 'rename') {
    if (words) live.value?.rename(words)
    else renameOpen.value = true
  } else if (name === 'stop') stopOpen.value = true
  else if (['model', 'effort', 'mode'].includes(name)) settingsControl.value?.open()
}
const presentation = computed(
  () =>
    props.presenter.presentation?.value ??
    nodeQueueView(
      props.presenter.messages.value,
      props.presenter.queued.value,
      props.presenter.projection.value.queuedInputs ?? [],
      {}
    )
)
const chatRoot = ref<HTMLElement | null>(null)
const keyboardOpen = ref(false)
const { measure: measureBottomGap } = useChatKeyboardGap(chatRoot)
const onInputFocus = (focused: boolean) => {
  if (focused) measureBottomGap()
  keyboardOpen.value = focused
}
const expanded = ref(false),
  sending = ref(false),
  permissionFixture = ref(false)
const scroller = ref<HTMLElement>()
const visibleCompletion = computed(() =>
  props.presenter.isStreaming.value
    ? undefined
    : assistantCompletion(props.presenter.messages.value.slice(-24).reverse())
)
useSeenChatResult(scroller, () => {
  const { registrationId, sessionId } = props.presenter.reference
  const completion = visibleCompletion.value
  return completion
    ? {
        chat: `node:${registrationId}:${sessionId}`,
        completion,
        path: `node:${registrationId}:${sessionId}`,
        at: props.presenter.messages.value.slice(-24).find((message) => message.id === completion)
          ?.timestamp,
      }
    : undefined
})

const segments = computed(() =>
  nodeChatSegments(
    presentation.value.messages,
    props.presenter.projection.value.messageSequences,
    props.switches,
    imageTarget.value
  )
)
const imageTarget = computed(() => {
  if (props.currentTarget) return props.currentTarget
  const { reference, binding, workspaceId } = props.presenter
  if (binding?.value)
    return bindPathTarget(reference, binding.value.project_id, binding.value.target)
  if (workspaceId?.value)
    return { ...reference, projectId: '', kind: 'workspace' as const, id: workspaceId.value }
  return undefined
})
const nodeGallery = ref<{ images: ViewerImage[]; index: number } | null>(null)
let galleryGeneration = 0
let galleryAbort: AbortController | undefined
onUnmounted(() => {
  ++galleryGeneration
  galleryAbort?.abort()
})
watch(
  () => props.presenter,
  () => {
    ++galleryGeneration
    galleryAbort?.abort()
    nodeGallery.value = null
  }
)
const imageRoot = (target: PathTarget) => nodeChatRoot(target)
const readImage = async (target: PathTarget, path: string): Promise<Blob> => {
  const file = await NodePathService.getInstance()
    .model(target.registrationId)
    .port.file(target, path)
  if (!file.image) throw new Error(t('kit.imageMissing'))
  return new Blob([file.image.bytes], { type: file.image.mime })
}
provide(CHAT_IMAGE_GALLERY, () =>
  nodeChatImages(segments.value, imageRoot, readImage, props.presenter.projection.value.children)
)
const openResource = (path: string, target?: PathTarget) => {
  const remote = /^https?:\/\//i.test(path)
  const destination = target ? nodeChatResource(path, target) : undefined
  if (!remote && (!destination || !isNodeImagePath(destination.path))) {
    if (props.openNodeResource) props.openNodeResource(path, target)
    else props.presenter.openResource(path)
    return
  }
  const own = ++galleryGeneration
  galleryAbort?.abort()
  const abort = (galleryAbort = new AbortController())
  const presenter = props.presenter,
    capturedTarget = imageTarget.value
  const pending = new Notice(t('kit.loadingImage'), 0)
  void (async () => {
    try {
      const projection = await presenter.imageGalleryProjection(abort.signal)
      if (own !== galleryGeneration) return
      const history = nodeChatSegments(
        projection.messages,
        projection.messageSequences,
        capturedTarget
          ? nodeChatSwitches(
              projection.unknown,
              capturedTarget,
              presenter.reference.sessionId,
              (id) => id,
              projection.unknown.some((event) => event.type === 'chat.restored')
            )
          : [],
        capturedTarget
      )
      const images = nodeChatImages(history, imageRoot, readImage, projection.children)
      const key = destination && target ? nodeImageKey(target, destination.path) : path
      let index = images.findIndex((image) => (image.key ?? image.path) === key)
      if (index < 0) {
        index = images.length
        images.push(
          remote
            ? { url: path, path, alt: '', type: 'remote' }
            : {
                url: '',
                path: destination.path,
                alt: destination.path.split('/').pop() || '',
                type: 'node',
                load: () => readImage(target, destination.path),
              }
        )
      }
      nodeGallery.value = { images, index }
    } catch (error) {
      if (own === galleryGeneration) nodeErrorNotice(error)
      console.debug('[Abele node] Chat image gallery unavailable', error)
    } finally {
      pending.hide()
    }
  })()
}
// Markdown invalidates a render when its resource context changes. Keep that context stable
// across message deltas, while preserving the worktree each historical segment belongs to.
const resourceContexts = new Map<string, (path: string) => void>()
const resourceOpener = (target?: PathTarget) => {
  const key = JSON.stringify(target ?? null)
  let open = resourceContexts.get(key)
  if (!open) {
    open = Object.assign((path: string) => openResource(path, target), {
      canOpen: (path: string) => !!target && !!nodeChatResource(path, target),
      context: () => (target ? nodeChatRoot(target) : undefined),
    })
    resourceContexts.set(key, open)
  }
  return open
}
const workspaces = () => {
  const node = NodeService.getInstance().nodes.value.find(
    (n) => n.id === props.presenter.reference.registrationId
  )
  if (node) openNodePanel(node)
}
const openMenu = (event: MouseEvent | KeyboardEvent) => {
  const menu = new Menu()
  if (!Platform.isMobile)
    menu.addItem((item) =>
      item
        .setTitle(t('commands.show-open-chats'))
        .setIcon('list-tree')
        .onClick(() => void showOpenChats(GlobalStore.getInstance().app))
    )
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.logRawSessionRecords.1c0258'))
      .setIcon('bug')
      .onClick(() => {
        console.debug('[Abele node] raw session records', {
          reference: props.presenter.reference,
          records: props.presenter.projection.value.unknown,
          artifacts: props.presenter.projection.value.artifacts,
        })
        new Notice(t('streamB.rawSessionRecordsLoggedToTheDeveloper.5fd714'))
      })
  )
  if (props.presenter.debuggerAvailable?.value === true)
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.debug.1a03bd'))
        .setIcon('bug-play')
        .onClick(() => {
          void openNodeDebugger(props.presenter)
        })
    )
  if (props.presenter.debuggerAvailable?.value === true)
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.runAProgram.ac87e8'))
        .setIcon('play')
        .onClick(() => {
          void startNodeProgram(props.presenter)
        })
    )
  if (props.presenter.debuggerAvailable?.value === true)
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.attachToARunningProgram.66133a'))
        .setIcon('plug')
        .onClick(() => {
          void attachNodeProgram(props.presenter)
        })
    )
  if (props.presenter.workspaceId?.value)
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.browseWorkspaceFiles.748cc2'))
        .setIcon('folder-open')
        .onClick(() => props.presenter.openFiles())
    )
  menu.addItem((i) =>
    i.setTitle(t('streamB.foldersAndWorktrees.29c05e')).setIcon('server').onClick(workspaces)
  )
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.rename.6fa62b'))
      .setIcon('pencil')
      .onClick(() => {
        menu.hide()
        if (props.renameInTree) props.renameInTree()
        else renameOpen.value = true
      })
  )
  if (live.value)
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.stopTheSession.0215d3'))
        .setIcon('octagon-x')
        .setWarning(true)
        .setSection('danger')
        .onClick(() => {
          menu.hide()
          stopOpen.value = true
        })
    )
  menu.addItem((i) =>
    i
      .setTitle(t('streamB.reconnect.bf8a9e'))
      .setIcon('refresh-cw')
      .onClick(() => {
        void props.presenter.connection.connect().catch(() => {})
      })
  )
  if (props.presenter.provider?.value === 'fake')
    menu.addItem((i) =>
      i
        .setTitle(t('streamB.askForPermission.7bd9e9'))
        .setIcon('shield-alert')
        .setChecked(permissionFixture.value)
        .onClick(() => {
          permissionFixture.value = !permissionFixture.value
        })
    )
  const button = event.currentTarget as HTMLElement
  const rect = button.getBoundingClientRect()
  menu.showAtPosition({ x: rect.left, y: rect.bottom }, button?.ownerDocument)
}
const send = async (text: string, _files: string[] = [], replyTo?: ChatReplyTo[]) => {
  if (live.value && /^\/(rename|stop|model|effort|mode)(\s|$)/.test(text.trim())) {
    onCommand(text.trim())
    props.presenter.draft.value.text = ''
    return
  }
  sending.value = true
  // The places replied to go as links over the words; the field's text held them as markers.
  const reply = replyTo?.length ? { replyTo, draft: props.presenter.draft.value.text } : undefined
  try {
    if (permissionFixture.value && props.presenter.provider?.value === 'fake')
      await props.presenter.send(
        text,
        [{ kind: 'permission', ttl_ms: 60000 }, { kind: 'echo' }],
        props.currentTarget,
        reply
      )
    else if (reply) await props.presenter.send(text, undefined, props.currentTarget, reply)
    else if (props.currentTarget) await props.presenter.send(text, undefined, props.currentTarget)
    else await props.presenter.send(text)
  } finally {
    sending.value = false
  }
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}
const chatInput = ref<InstanceType<typeof AiChatInput> | null>(null)
/** This session's draft for words still being transcribed, until its tab is closed. */
const draftHome = () => {
  const { presenter } = props
  return () => (presenter.isDestroyed ? null : presenter.draft.value)
}
const attachmentInput = ref<HTMLInputElement | null>(null)
const attaching = ref(false)
let disposed = false
onUnmounted(() => {
  disposed = true
})
const attachFile = async (event: Event) => {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || attaching.value) return
  const presenter = props.presenter
  attaching.value = true
  try {
    const quote = await nodeAttachmentText(file)
    if (disposed || props.presenter !== presenter) return
    const text = [presenter.draft.value.text, quote].filter(Boolean).join('\n\n')
    if (new TextEncoder().encode(text).length > 60 * 1024)
      throw new Error(t('streamB.nodeAttachmentTooLarge'))
    presenter.draft.value.text = text
  } catch (error) {
    if (!disposed && props.presenter === presenter)
      presenter.error.value =
        error instanceof Error ? error.message : t('streamB.nodeAttachmentTextOnly')
  } finally {
    attaching.value = false
  }
}
/** Back to the words a place replies to: its message brought into view, the words flashed. */
const showReply = (to: ChatReplyTo) => {
  const el = scroller.value?.querySelector<HTMLElement>(
    `[data-node-message="${CSS.escape(to.messageId)}"]`
  )
  if (!el) {
    new Notice(t('streamB.thatMessageIsNoLongerInThis.b1fd76'))
    return
  }
  el.scrollIntoView({ block: 'center' })
  const words = el.querySelector<HTMLElement>('[data-find-part="content"]')
  if (words && to.start !== undefined) flashMessagePassage(words, to.quote, to.start)
}
const retry = (messageId: string) => {
  if (offline.value || sending.value) return
  const messages = props.presenter.messages.value
  const failed = messages.find((message) => message.id === messageId)
  const input = messages.find(
    (message) => message.id === failed?.retryInputId && message.role === 'user'
  )
  if (input) void send(input.content)
}
const historyAction = (messageId: string, action: NodeHistoryAction) => {
  const presenter = props.presenter
  const state = presenter.historyState(messageId)
  if (!state || state.reason) return
  if (action === 'rewind' || action === 'edit') {
    openComponentDialog(
      () => NodeChatHistoryDialog,
      {
        action,
        initialText: state.input?.content ?? '',
        readPreview: () => presenter.historyPreview(messageId),
        restore: (files: Parameters<typeof presenter.restoreHistory>[3], text?: string) =>
          presenter.restoreHistory(messageId, action, text, files),
      },
      { key: `node-history:${presenter.id}` }
    ).ready.catch((error: unknown) => {
      presenter.error.value = presentUiError(error)
    })
  } else
    void presenter.restoreHistory(messageId, action).catch((error: unknown) => {
      presenter.error.value = presentUiError(error)
    })
}
/** An earlier page arriving keeps the words you are reading where they are. */
let keepFromBottom: number | null = null
const loadOlder = async () => {
  const el = scroller.value
  if (!el || !props.presenter.loadOlder || props.presenter.olderState?.value === 'loading') return
  keepFromBottom = el.scrollHeight - el.scrollTop
  try {
    await props.presenter.loadOlder()
  } finally {
    await nextTick()
    if (keepFromBottom !== null) el.scrollTop = el.scrollHeight - keepFromBottom
    keepFromBottom = null
  }
}
/** Near the top of what is shown, the page before it is read; also while the list does not fill
 *  the pane, so a short window is never a dead end. */
const onScroll = () => {
  const el = scroller.value
  if (!el) return
  const { scrollHeight, scrollTop, clientHeight } = el
  if (clientHeight <= 0) return
  const gap = scrollHeight - scrollTop - clientHeight
  // A queued scroll event can arrive after streamed content grew. Distance from the new
  // bottom alone is not evidence that the reader scrolled away. Prefix eviction can also
  // move the scroll anchor upwards as the list shrinks.
  if (gap < 80) stickToEnd = true
  else if (scrollTop < lastScrollTop && scrollHeight >= lastScrollHeight) stickToEnd = false
  lastScrollTop = scrollTop
  lastScrollHeight = scrollHeight
  showScrollDown.value = chatScrollDownVisibility(showScrollDown.value, gap, clientHeight)
  if (scrollTop < 300 && props.presenter.hasOlder?.value) void loadOlder()
}
/** The chat follows its end: opened, it shows the latest words even once they finish rendering. */
let stickToEnd = true
let lastScrollTop = 0
let lastScrollHeight = 0
const showScrollDown = ref(false)
const followEnd = (el: HTMLElement) => {
  el.scrollTop = el.scrollHeight
  lastScrollTop = el.scrollTop
  lastScrollHeight = el.scrollHeight
  showScrollDown.value = false
}
const jumpToLatest = () => {
  const el = scroller.value
  if (!el) return
  keepFromBottom = null
  stickToEnd = true
  followEnd(el)
}
const settle = new ResizeObserver(() => {
  const el = scroller.value
  if (!el || keepFromBottom !== null) return
  const { scrollHeight, clientHeight } = el
  if (clientHeight <= 0) return
  if (stickToEnd) followEnd(el)
  else {
    showScrollDown.value = chatScrollDownVisibility(
      showScrollDown.value,
      scrollHeight - lastScrollTop - clientHeight,
      clientHeight
    )
  }
  if (scrollHeight <= clientHeight && props.presenter.hasOlder?.value) void loadOlder()
})
onUnmounted(() => settle.disconnect())
watch(
  () => [
    props.presenter.messages.value,
    props.presenter.rejected.value,
    props.presenter.error.value,
    props.presenter.connection.error.value,
  ],
  async () => {
    await nextTick()
    const el = scroller.value
    if (!el) return
    settle.disconnect()
    // A failure banner above the list changes its viewport without changing any
    // message. Later wraps in a failure row also need to reach the current end.
    settle.observe(el)
    for (const child of el.children) settle.observe(child)
    // A closed drawer has no layout. Zero heights do not mean its history is too short.
    // The resize observer follows the end and fills a genuinely short pane on reveal.
    if (keepFromBottom !== null || el.clientHeight <= 0) return
    if (stickToEnd) followEnd(el)
    if (el.scrollHeight <= el.clientHeight && props.presenter.hasOlder?.value) void loadOlder()
  },
  { immediate: true }
)
</script>
<style lang="scss">
.abele-node-chat {
  > .abele-ai-chat__error {
    flex-shrink: 0;
    padding-inline: var(--size-4-3);
    overflow-wrap: anywhere;
  }
  &__older {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--size-4-2);
    padding: var(--size-4-2);
    color: var(--text-muted);
    font-size: var(--font-ui-smaller);
  }
  &__draft-note {
    flex-shrink: 0;
    padding: var(--size-4-2);
  }
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  .abele-ai-chat__header-actions {
    flex-shrink: 0;
  }
  /* The agent as the regular chat's header names it: a dropdown that opens its menu. */
  .abele-agent-selector {
    flex: 1;
    min-width: 0;
  }
  &__agent {
    max-width: min(12em, 100%);
    min-width: 0;
    text-align: start;
    .abele-obsidian-button__label {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .abele-obsidian-button__trailing-icon {
      flex-shrink: 0;
    }
  }
  /* Where the agent works: one quiet line under the header. */
  &__place {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    gap: var(--size-4-2);
    min-width: 0;
    padding: 0 var(--size-4-3) var(--size-4-1);
    color: var(--text-muted);
    font-size: var(--font-ui-smaller);

    .abele-worktree-chip {
      flex: 0 1 auto;
      min-width: 0;
    }
    &:empty {
      display: none;
    }
  }
  &__offline {
    flex: 0 0 auto;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-red);
  }
  &__node {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  container-type: inline-size;
  body.is-mobile &.abele-keyboard-open {
    flex: 0 0 auto;
    height: calc(100% - max(0px, var(--keyboard-height, 0px) - var(--abele-bottom-gap, 0px)));
  }
  body.is-mobile.mod-toolbar-open &.abele-keyboard-open {
    height: calc(
      100% - max(
          0px,
          var(--keyboard-height, 0px) +
            var(--mobile-toolbar-height, 0px) - var(--abele-bottom-gap, 0px)
        )
    );
  }

  body.is-phone.is-sidebar-web-view.has-native-chrome .workspace-drawer & {
    flex: 0 0 auto;
    height: calc(100% - max(0px, var(--abele-sidebar-inset, 0px) - var(--abele-bottom-gap, 0px)));
    padding-bottom: 0;
  }
  .abele-chat-msg__diff,
  .abele-chat-msg__new-file {
    max-height: none;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
</style>

<style>
.abele-node-provider-blocked {
  display: inline-flex;
  color: var(--color-orange);
  vertical-align: middle;
}
</style>
