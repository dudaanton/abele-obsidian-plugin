import { computed, ref, watch, type Ref } from 'vue'
import type { ChatSession } from '@/ai/ChatSession'
import type { ChatMessage } from '@/ai/types'
import { nodeCommitPreview } from '@/node/nodeCommitPreview'

interface CommitPreviewOptions {
  message: () => ChatMessage
  session: Readonly<Ref<ChatSession | null | undefined>>
  params: Readonly<Ref<Record<string, unknown>>>
  /** The arguments with the edit being typed applied: another target reads its own evidence. */
  effectiveParams: Readonly<Ref<Record<string, unknown>>>
}

/** The staged files behind a commit request. Until they are read, the card cannot allow it. */
export function useCommitPreview({
  message,
  session,
  params,
  effectiveParams,
}: CommitPreviewOptions) {
  const commitPreview = ref<Awaited<ReturnType<typeof nodeCommitPreview>> | null>(null)
  const commitPreviewError = ref('')
  const commitRefresh = ref(0)
  const commitBlocked = computed(
    () =>
      message().toolName === 'node_git_commit' &&
      (!commitPreview.value || !!commitPreviewError.value)
  )
  const commitDiffs = ref<Record<string, boolean>>({})
  watch(
    [
      session,
      params,
      () => message().toolCallId ?? message().id,
      () =>
        JSON.stringify(
          ['node', 'project', 'workspace', 'target_kind', 'expected_head'].map(
            (key) => effectiveParams.value[key]
          )
        ),
      () => message().toolName,
      commitRefresh,
    ],
    async ([owner, _args, _call, _target, name], _previous, cleanup) => {
      commitPreview.value = null
      commitDiffs.value = {}
      commitPreviewError.value = ''
      if (!owner || name !== 'node_git_commit') return
      const controller = new AbortController()
      cleanup(() => controller.abort())
      try {
        const preview = await nodeCommitPreview(
          owner,
          { ...effectiveParams.value },
          undefined,
          controller.signal,
          (listed) => {
            if (!controller.signal.aborted) commitPreview.value = listed
          }
        )
        if (!controller.signal.aborted) commitPreview.value = preview
      } catch (error) {
        if (!controller.signal.aborted)
          commitPreviewError.value = error instanceof Error ? error.message : String(error)
      }
    },
    { immediate: true }
  )

  return { commitPreview, commitPreviewError, commitRefresh, commitBlocked, commitDiffs }
}
