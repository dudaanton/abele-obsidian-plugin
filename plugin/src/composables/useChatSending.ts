import { nextTick, type Ref } from 'vue'
import { Notice, TFile } from 'obsidian'
import type { ChatSession } from '@/ai/ChatSession'
import { fileMentions } from '@/ai/fileMentions'
import { agentReplyText, composerText } from '@/ai/replyLinks'
import { discoverSkills } from '@/ai/tools/SkillTool'
import type { ChatReplyTo } from '@/ai/types'
import type AiChatInput from '@/components/AiChatInput.vue'
import { t } from '@/i18n'
import { GlobalStore } from '@/stores/GlobalStore'
import { filesOf } from './useChatComposer'

interface ChatSendingOptions {
  session: Ref<ChatSession | null>
  chatInput: Ref<InstanceType<typeof AiChatInput> | null>
  composing: Ref<boolean>
  isExecutingTool: Ref<boolean>
  scrollOnUserSend: () => void
  focusComposer: () => void
  reportReplyError: (error: unknown) => void
  applyAiModelProperty: (modelKey: string | undefined) => void
  openSetup: (tab: string) => void
  openHistory: () => void
  onNewTab: () => Promise<string | null>
}

/**
 * What the composer gives the conversation and takes back from it: messages, commands and
 * skills on the way in; a stopped or edited queue on the way out. A conversation has one send
 * waiting for its history at a time, and that is the state kept here.
 */
export function useChatSending(options: ChatSendingOptions) {
  const {
    session,
    chatInput,
    composing,
    isExecutingTool,
    scrollOnUserSend,
    focusComposer,
    reportReplyError,
    applyAiModelProperty,
    openSetup,
    openHistory,
    onNewTab,
  } = options

  const awaitingAdmission = new WeakSet<ChatSession>()
  const onSend = async (content: string, attachments: string[] = [], replyTo?: ChatReplyTo[]) => {
    const s = session.value
    if (!s) return

    // Update draft content if editing
    if (s.draft.value.editingDraftId) {
      if (attachments.length)
        s.updateDraftContent(s.draft.value.editingDraftId, content, replyTo, attachments)
      else if (replyTo?.length) s.updateDraftContent(s.draft.value.editingDraftId, content, replyTo)
      else s.updateDraftContent(s.draft.value.editingDraftId, content)
      delete s.draft.value.editingDraftId
      return
    }

    // Answer pending question with typed text
    if (s.pendingQuestions.value) {
      // An answer is the tool's result, which is text. Its files go right behind it as a message
      // of their own, which waits in the queue and reaches the agent in the same turn.
      const files = attachments.length ? s.sendMessage('', attachments) : undefined
      s.answerCurrentQuestion(
        [
          agentReplyText(content, replyTo),
          attachments.length && `(attached: ${attachments.join(', ')})`,
        ]
          .filter(Boolean)
          .join('\n')
      )
      await files
      return
    }

    if (awaitingAdmission.has(s)) return
    // Auto-reject pending tool call when user sends a message instead
    if (s.pendingToolCalls.value.length > 0) {
      // Whatever goes wrong with the call behind it is said on that call's own card.
      void Promise.resolve(s.rejectToolCall('User sent a new message')).catch((error: unknown) => {
        console.error('[Abele] Could not go on after a refused tool call', error)
      })
    }

    for (const path of fileMentions(content)) s.scopeResolver.addFile(path)
    scrollOnUserSend()
    if (s.phoneHistoryPaged) {
      const draft = s.draft.value
      const text = draft.text
      const files = draft.attachments.slice()
      awaitingAdmission.add(s)
      try {
        await s.sendComposerMessage(content, attachments, replyTo, () => {
          awaitingAdmission.delete(s)
          if (
            draft.text !== text ||
            draft.attachments.length !== files.length ||
            files.some((file, i) => draft.attachments[i] !== file)
          )
            return
          if (session.value === s && chatInput.value?.takeDraft() === draft) {
            chatInput.value.putDraft({ text: '', attachments: [] })
            composing.value = false
          } else {
            draft.text = ''
            draft.attachments = []
          }
        })
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) reportReplyError(error)
      } finally {
        awaitingAdmission.delete(s)
      }
      return
    }
    // A message that replies to nothing goes as it always did.
    if (replyTo?.length) await s.sendMessage(content, attachments, undefined, replyTo)
    else await s.sendMessage(content, attachments)
  }

  const onCommand = async (command: string, accepted?: () => void) => {
    const s = session.value
    if (!s) return

    switch (command) {
      case '/compact':
        s.compact().catch(() => {
          return
        })
        break
      case '/new':
        if ((await onNewTab()) && accepted) void nextTick(accepted)
        break
      case '/load':
        openHistory()
        break
      case '/scope':
        openSetup('scope')
        break
      case '/prompt':
        // The prompts are in the «/» list now: open it.
        chatInput.value?.setText('/')
        break
      default:
        if (command.startsWith('/')) {
          await onSkillCommand(command, accepted)
        }
    }
  }

  const getSkillModelKey = (skillName: string): string | undefined => {
    const { app } = GlobalStore.getInstance()
    const skills = discoverSkills()
    const skill = skills.find((s) => s.name === skillName)
    if (!skill) return undefined
    const file = app.vault.getAbstractFileByPath(skill.path)
    if (!(file instanceof TFile)) return undefined
    const cache = app.metadataCache.getFileCache(file)
    return cache?.frontmatter?.['ai-model'] as string | undefined
  }

  const onSkillCommand = async (command: string, accepted?: () => void) => {
    const rest = command.slice(1)
    const spaceIdx = rest.indexOf(' ')
    const skillName = spaceIdx >= 0 ? rest.slice(0, spaceIdx).trim() : rest.trim()
    const args = spaceIdx >= 0 ? rest.slice(spaceIdx + 1).trim() : ''

    const skills = discoverSkills()
    if (!skills.some((s) => s.name === skillName)) {
      new Notice(t('streamB.unknownCommand.bdfb15', { v0: String(skillName) }))
      return
    }

    const owner = session.value
    if (!owner || awaitingAdmission.has(owner)) return
    const apply = () => {
      if (session.value !== owner) return
      applyAiModelProperty(getSkillModelKey(skillName))
      scrollOnUserSend()
    }
    awaitingAdmission.add(owner)
    try {
      await owner.injectSkill(skillName, args || undefined, () => {
        awaitingAdmission.delete(owner)
        apply()
        accepted?.()
      })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) reportReplyError(error)
    } finally {
      awaitingAdmission.delete(owner)
    }
  }

  const onAbort = () => {
    const s = session.value
    if (!s) return

    // Stopping cancels what was queued behind the answer, so the text goes back where it was
    // typed rather than disappearing: after whatever is in the box now, in the order it was sent.
    const queued = s.takeQueuedMessages()
    if (queued.length) {
      const { app } = GlobalStore.getInstance()
      const draft = chatInput.value?.takeDraft() ?? { text: '', attachments: [] }
      const files = queued
        .flatMap((q) => q.attachments ?? [])
        .map((path) => app.vault.getAbstractFileByPath(path))
        .filter((file): file is TFile => file instanceof TFile)
      chatInput.value?.putDraft({
        text: [...queued.map((q) => composerText(q.content, q.replyTo)), draft.text]
          .filter(Boolean)
          .join('\n'),
        attachments: [...draft.attachments, ...files.filter((f) => !draft.attachments.includes(f))],
      })
    }

    if (isExecutingTool.value) {
      s.abortToolExecution()
    } else {
      s.abort()
    }
  }

  const onRemoveQueued = (id: string) => session.value?.removeQueuedMessage(id)

  const onEditQueued = (id: string) => {
    const s = session.value
    const input = chatInput.value
    const queued = s?.queuedMessages.value.find((q) => q.id === id)
    if (!s || !input || !queued) return
    const draft = input.takeDraft()
    input.putDraft({
      text: [composerText(queued.content, queued.replyTo), draft.text].filter(Boolean).join('\n'),
      attachments: [
        ...draft.attachments,
        ...filesOf(queued.attachments).filter(
          (file) => !draft.attachments.some((a: TFile) => a.path === file.path)
        ),
      ],
    })
    s.removeQueuedMessage(id)
    void nextTick(focusComposer)
  }

  const onContinue = async () => {
    scrollOnUserSend()
    await session.value?.sendMessage('Continue')
  }

  return { onSend, onCommand, onAbort, onContinue, onRemoveQueued, onEditQueued }
}
