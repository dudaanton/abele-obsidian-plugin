import { computed, shallowRef, watch, type Ref } from 'vue'
import { ChatService } from '@/ai/ChatService'
import { CommentService } from '@/ai/CommentService'
import { RunStorage } from '@/ai/RunStorage'
import { collapsedToolLabel, readableToolName } from '@/ai/toolLine'
import { fileTriggerEntries } from '@/automations/VaultFileTriggers'
import {
  backgroundCommandEntries,
  isBackgroundTaskActive,
} from '@/automations/VaultBackgroundCommands'
import type { ChatMessage } from '@/ai/types'
import type { ChatTreeChat } from './chatTree'
import {
  assistantCompletion,
  chatActivity,
  pendingApproval,
  terminalNodeActivity,
  type ChatActivity,
} from './ChatActivity'
import type { ChatActivityIndex } from './ChatActivityIndex'

const excerptOf = (text?: string) => text?.slice(0, 400).replace(/\s+/g, ' ').trim().slice(0, 140)

function tailOf(messages: readonly ChatMessage[]) {
  return messages.slice(-24).reverse()
}

function readable(tail: ChatMessage[]) {
  return tail.find(
    (message) =>
      (message.role === 'assistant' || message.role === 'user') &&
      !!excerptOf(message.content) &&
      !message.error
  )
}

export function useChatActivity(
  chat: () => ChatTreeChat,
  visible: Ref<boolean>,
  index: ChatActivityIndex
) {
  const service = ChatService.getInstance()
  const id = computed(() => chat().id)
  const slot = shallowRef<Ref<ChatActivity>>()
  watch(
    id,
    (key, _, cleanup) => {
      slot.value = index.retain(key)
      cleanup(() => index.release(key))
    },
    { immediate: true }
  )

  const session = computed(() => {
    void service.tabOrder.value
    return (
      service.getSession(id.value) ??
      (chat().nested === 'discussion'
        ? CommentService.getInstance().getSessionByFile(id.value)
        : null)
    )
  })
  const node = computed(() => {
    void service.tabOrder.value
    return service.getNodeSession(id.value)
  })
  const run = computed(
    () => id.value.startsWith('run:') && RunStorage.getInstance().currentActivity(id.value.slice(4))
  )
  const path = computed(
    () => session.value?.currentChatFile.value?.path ?? chat().foldId ?? id.value
  )
  const listening = computed(
    () =>
      fileTriggerEntries.value.some((entry) => entry.chat === path.value && !entry.paused) ||
      backgroundCommandEntries.value.some(
        (task) =>
          task.command?.path === path.value &&
          !!task.listener &&
          !task.hidden &&
          isBackgroundTaskActive(task)
      )
  )

  const phase = shallowRef<'thinking' | 'writing'>()
  const progress = shallowRef<number>()
  watch(
    () => (visible.value ? session.value : null),
    (current, _, cleanup) => {
      if (!current) return
      cleanup(
        watch(
          [current.streamingThinking, current.streamingContent],
          ([thinking, writing], [oldThinking, oldWriting]) => {
            if (!current.isStreaming.value) return
            const next =
              writing && writing !== oldWriting
                ? 'writing'
                : thinking && thinking !== oldThinking
                  ? 'thinking'
                  : undefined
            if (!next) return
            const now = Date.now()
            if (!progress.value || now - progress.value >= 250) {
              phase.value = next
              progress.value = now
            }
          }
        )
      )
    },
    { immediate: true }
  )
  watch(
    () => session.value?.isStreaming.value,
    (streaming) => {
      if (!streaming) phase.value = undefined
    }
  )

  watch(
    () => {
      if (!visible.value) return
      const row = chat()
      const local = session.value
      const remote = node.value
      const helper = run.value || undefined
      const runStatus = helper?.status ?? row.runStatus
      const tail = tailOf(local?.messages.value ?? remote?.messages.value ?? [])
      const latest = readable(tail)
      const working = !!(
        local?.isStreaming.value ||
        remote?.isStreaming.value ||
        runStatus === 'running' ||
        (!helper && row.state === 'working')
      )
      const attention = local?.attention.value
      const prompts = remote?.projection.value.prompts
      const recentError = attention?.errors?.findLast(
        (error) =>
          !error.seen &&
          error.at >= (latest?.timestamp ?? 0) &&
          error.at >= (attention.run?.at ?? 0)
      )
      const questions = local?.pendingQuestions.value
      const question = questions?.questions[questions.currentIndex]?.question
      const approval = local && pendingApproval(local.pendingToolCalls.value, local.messages.value)
      const terminal = terminalNodeActivity(
        remote?.projection.value.state,
        remote?.projection.value.terminalOutcome
      )
      const partial = latest?.role === 'assistant' && latest.incompleteReply && !working
      const executing = local?.isExecutingTool.value
      const activeTools = tail.filter((message) => {
        if (message.role !== 'tool-call') return false
        if (local)
          return !!message.toolCallId && attention?.tools?.[message.toolCallId] === 'executing'
        return (
          working &&
          message.toolStatus === 'approved' &&
          !message.toolResult &&
          !message.toolExecution
        )
      })
      const tool =
        activeTools[0] ??
        (executing
          ? tail.find(
              (message) =>
                message.role === 'tool-call' &&
                message.toolStatus === 'approved' &&
                !message.toolResult &&
                !message.toolExecution
            )
          : undefined)
      const toolFile = tool?.toolPaths?.[0]?.split(/[/\\]/).at(-1)
      const completionId =
        runStatus === 'done'
          ? id.value.slice(4)
          : !working && !terminal
            ? assistantCompletion(tail)
            : undefined
      const at = Math.max(
        row.at || 0,
        helper?.at ?? 0,
        tail[0]?.timestamp ?? 0,
        working ? (progress.value ?? 0) : 0,
        attention?.run?.at ?? 0,
        attention?.question?.at ?? 0
      )
      return {
        at: at || undefined,
        approval: !!(
          approval ||
          local?.listenerReview.value ||
          prompts?.some((prompt) => prompt.state === 'pending' && prompt.kind !== 'questionnaire')
        ),
        question: !!(
          questions ||
          prompts?.some(
            (prompt) => prompt.state === 'pending' && prompt.kind === 'questionnaire'
          ) ||
          remote?.connection.obsidian?.questionnaires.value.some(
            (prompt) => prompt.state === 'pending'
          )
        ),
        offline: !!remote && remote.connection.state.value !== 'connected',
        error: !!(
          local?.error.value ||
          (!working && recentError) ||
          terminal === 'error' ||
          (terminal !== 'interrupted' && (remote?.error.value || remote?.rejected.value.length)) ||
          runStatus === 'error' ||
          row.state === 'failed'
        ),
        interrupted: !!(
          partial ||
          terminal === 'interrupted' ||
          runStatus === 'aborted' ||
          attention?.run?.status === 'interrupted'
        ),
        compacting: local?.isCompacting.value || remote?.projection.value.live.compacting,
        tool: !!(executing || tool || helper?.tool),
        parallelTools: Math.max(0, activeTools.length - 1),
        thinking: working && phase.value === 'thinking',
        writing: working && phase.value === 'writing',
        working,
        queued:
          local?.queuedMessages.value.length ??
          (remote && (remote.queued.value.length || remote.projection.value.queuedInputs.length)
            ? Object.keys(remote.presentation.value.states).length
            : 0),
        listening: listening.value,
        empty:
          runStatus === undefined &&
          (local
            ? !local.allMessages.value.length && !local.archivedMessageCount.value
            : !!remote?.projection.value.session &&
              !remote.messages.value.length &&
              !remote.hasOlder.value),
        completionId,
        completionAt: tail.find((message) => message.id === completionId)?.timestamp,
        identity: local?.chatIdentity ?? path.value,
        excerpt: working ? undefined : excerptOf(latest?.content ?? helper?.excerpt),
        subject: excerptOf(
          question ??
            local?.listenerReview.value?.path ??
            helper?.tool ??
            (approval || tool
              ? [
                  approval ? readableToolName(approval.name) : tool && collapsedToolLabel(tool),
                  !approval && toolFile,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : undefined)
        ),
      }
    },
    (snapshot, previous) => {
      if (snapshot) index.publish(id.value, snapshot, previous !== undefined)
    },
    { immediate: true }
  )

  return computed(() => slot.value?.value ?? chatActivity({}))
}
