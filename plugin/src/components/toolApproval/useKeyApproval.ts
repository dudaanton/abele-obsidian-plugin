import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import type { Prompt } from '@abele/node-client'
import { t } from '@/i18n'
import type { ChatSession } from '@/ai/ChatSession'
import type { ChatMessage } from '@/ai/types'
import {
  secretNames,
  secretRequestInfo,
  fetchKeyParams,
  secretRequestForTool,
  allowSecretRequestOrigins,
  type DownloadKeyRecipient,
  canSendSavedKeyOnce,
  isDownloadTool,
} from '@/ai/tools/secretUtils'
import type { PromptAnswerState } from '@/node/promptAnswers'
import { AbeleConfig } from '@/services/AbeleConfig'

interface KeyApprovalOptions {
  /** The card's own props, still reactive: the request can be replaced while consent is saved. */
  props: Readonly<{
    message: ChatMessage
    nodePrompt?: Prompt
    disabled?: boolean
    answerState?: PromptAnswerState
  }>
  session: Readonly<Ref<ChatSession | null | undefined>>
  params: Readonly<Ref<Record<string, unknown>>>
  effectiveParams: Readonly<Ref<Record<string, unknown>>>
  obsidianCall: Readonly<Ref<boolean>>
  isEditing: Readonly<Ref<boolean>>
  parseError: Ref<string>
  /** Answers a node's prompt once its address is remembered. */
  approve: () => void
  /** Waits for the answer to a call, saying on the card what went wrong with it. */
  answer: (given: Promise<void> | undefined) => Promise<void>
}

/**
 * Which saved keys a request would send and where, and the consent that remembers the address.
 * Owns that transaction: it is aborted when the request is answered, denied or taken away.
 */
export function useKeyApproval({
  props,
  session,
  params,
  effectiveParams,
  obsidianCall,
  isEditing,
  parseError,
  approve,
  answer,
}: KeyApprovalOptions) {
  const keyRevision = ref(0)
  // The summary and action share the same unresolved snapshot. Unsaved MCP edits must
  // not silently replace the request the person saw before clicking trust.
  const currentKeyRequest = () => {
    const name = props.message.toolName ?? ''
    return secretRequestForTool(name, fetchKeyParams(name, effectiveParams.value, session.value))
  }
  const resolvedKeyRequest = computed(() => {
    if (props.nodePrompt && (!obsidianCall.value || !downloadKeyRequest.value)) return null
    void keyRevision.value
    void AbeleConfig.getInstance().version.value
    return currentKeyRequest()
  })
  const downloadKeyRequest = computed(() =>
    props.nodePrompt
      ? isDownloadTool(props.message.toolName ?? '')
      : canSendSavedKeyOnce(props.message.toolName ?? '', effectiveParams.value)
  )
  const keyRequest = computed(() => secretNames(resolvedKeyRequest.value).length > 0)
  const keyInfo = computed(() => {
    void keyRevision.value
    if (!keyRequest.value) return null
    try {
      const info = secretRequestInfo(resolvedKeyRequest.value)
      if (props.nodePrompt) {
        const preview = props.nodePrompt.input?.preview as Record<string, unknown> | undefined
        const recipient = preview?.downloadKeyRecipient as Partial<DownloadKeyRecipient> | undefined
        if (
          recipient?.origin !== info.origin ||
          !Array.isArray(recipient.bindings) ||
          recipient.bindings.length !== info.bindings.length ||
          !info.bindings.every(
            ({ name, keyId }, index) =>
              recipient.bindings?.[index]?.name === name &&
              recipient.bindings[index].keyId === keyId
          )
        )
          return null
      }
      return info
    } catch {
      return null
    }
  })
  const keyApprovalBusy = ref(false)
  const nodeKeyMismatch = computed(() => {
    const preview = props.nodePrompt?.input?.preview as Record<string, unknown> | undefined
    return (
      !!props.nodePrompt && (keyRequest.value || !!preview?.downloadKeyRecipient) && !keyInfo.value
    )
  })
  const nodeKeyBlocked = computed(
    () => nodeKeyMismatch.value || (!!props.nodePrompt && !!keyInfo.value?.missing.length)
  )
  let keyApprovalController: AbortController | null = null
  let unmounted = false
  onUnmounted(() => {
    unmounted = true
    keyApprovalController?.abort()
  })
  watch(
    () => props.message.toolStatus,
    (status) => {
      if (status !== 'pending') keyApprovalController?.abort()
    }
  )
  const allowKeyAddress = async () => {
    const s = session.value
    const tc = s?.pendingToolCalls?.value[0]
    const messageId = props.message.id
    const prompt = props.nodePrompt
    if (
      keyApprovalBusy.value ||
      (tc &&
        (tc.id !== props.message.toolCallId ||
          tc.name !== props.message.toolName ||
          JSON.stringify(tc.arguments) !== JSON.stringify(params.value) ||
          !s?.messages.value.some(
            (message) => message.id === messageId && message.toolCallId === tc.id
          )))
    )
      return
    const name = props.message.toolName ?? ''
    const originalArgs = JSON.stringify(tc?.arguments)
    const args = JSON.parse(JSON.stringify(effectiveParams.value))
    try {
      const request = resolvedKeyRequest.value
      if (!request) return
      const binding = JSON.stringify(request)
      const info = keyInfo.value
      if (!info) return
      const originalKeys = JSON.stringify(info.bindings)
      const controller = new AbortController()
      keyApprovalController = controller
      keyApprovalBusy.value = true
      await allowSecretRequestOrigins(
        request,
        info.bindings,
        controller.signal,
        () => {
          if (
            props.nodePrompt !== prompt ||
            (prompt && (props.disabled || props.answerState || prompt.state !== 'pending')) ||
            JSON.stringify(currentKeyRequest()) !== binding
          )
            throw new Error(t('streamB.theRequestChanged.5f08c5'))
        },
        () => {
          keyRevision.value++
        }
      )
      if (
        prompt &&
        props.nodePrompt === prompt &&
        prompt.state === 'pending' &&
        !controller.signal.aborted &&
        !unmounted
      ) {
        approve()
        return
      }
      // MCP recipients and headers come from settings, not tool arguments. Recheck the
      // resolved request at continuation too, after the consent transaction has settled.
      const currentRequest = currentKeyRequest()
      if (
        s &&
        tc &&
        currentRequest &&
        JSON.stringify(currentRequest) === binding &&
        JSON.stringify(secretRequestInfo(currentRequest).bindings) === originalKeys &&
        !unmounted &&
        !controller.signal.aborted &&
        session.value === s &&
        s.pendingToolCalls.value[0] === tc &&
        tc.name === name &&
        props.message.id === messageId &&
        props.message.toolCallId === tc.id &&
        props.message.toolName === name &&
        JSON.stringify(tc.arguments) === originalArgs &&
        JSON.stringify(effectiveParams.value) === JSON.stringify(args) &&
        !s.needsApproval(name, args)
      )
        // The address was remembered; only the call itself can fail from here on.
        await answer(
          s.approveToolCall(
            isEditing.value ? args : undefined,
            false,
            tc.id,
            downloadKeyRequest.value
              ? { origin: info.origin, bindings: info.bindings, requireRemembered: true }
              : undefined
          )
        )
    } catch {
      keyRevision.value++
      if (!unmounted) parseError.value = t('streamB.couldNotSaveKeyPermissionReviewThe.0d67e9')
    } finally {
      keyApprovalController = null
      if (!unmounted) keyApprovalBusy.value = false
    }
  }

  return {
    keyInfo,
    keyRequest,
    downloadKeyRequest,
    nodeKeyMismatch,
    nodeKeyBlocked,
    keyApprovalBusy,
    allowKeyAddress,
    abortKeyApproval: () => keyApprovalController?.abort(),
  }
}
