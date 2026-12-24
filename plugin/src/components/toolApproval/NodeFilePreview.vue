<template>
  <ChatToolFiles :message="message" />
  <Diff
    v-if="nodeFileDiff"
    :text-left="nodeFileDiff.old"
    :text-right="nodeFileDiff.new"
    :path="String(params.path || '')"
    class="abele-tool-approval__diff"
  />
  <p v-if="nodeFilePreviewError" role="status">{{ nodeErrorWords(nodeFilePreviewError) }}</p>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChatService } from '@/ai/ChatService'
import type { ChatMessage } from '@/ai/types'
import { nodeErrorWords } from '@/node/errorWords'
import ChatToolFiles from '../chat/ChatToolFiles.vue'
import Diff from '../Diff.vue'
import { promptString } from './commandEvidence'

const props = defineProps<{ message: ChatMessage; params: Record<string, unknown> }>()

const nodeFileBefore = ref<string | null>(null)
const nodeFilePreviewError = ref('')
const nodeFileDiff = computed(() => {
  const p = props.params
  const name = props.message.toolName
  if (name === 'node_edit' || name === 'node_replace')
    return { old: promptString(p.old_text), new: promptString(p.new_text) }
  if (name === 'node_write' && (p.expected_content_id === null || nodeFileBefore.value !== null))
    return { old: nodeFileBefore.value ?? '', new: promptString(p.text) }
  if (name === 'node_rm' && nodeFileBefore.value !== null)
    return { old: nodeFileBefore.value, new: '' }
  return null
})
watch(
  () => [props.message.toolName, props.params] as const,
  async ([name, p], _, onCleanup) => {
    nodeFileBefore.value = null
    nodeFilePreviewError.value = ''
    if (!['node_write', 'node_rm'].includes(name ?? '') || p.expected_content_id === null) return
    const session = ChatService.getInstance().activeSession.value
    if (!session) return
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    try {
      const { createNodeTools } = await import('@/ai/tools/node')
      const reader = createNodeTools().find((tool) => tool.name === 'node_read')!
      const result = await reader.execute('owner-file-preview', p, controller.signal, {
        session,
        scope: session.scopeResolver,
        interactive: true,
        approved: false,
      })
      const value = JSON.parse(result.content.map((part) => part.text).join('')) as {
        text: string
        content_id: string
      }
      if (value.content_id !== p.expected_content_id || typeof value.text !== 'string')
        throw new Error('stale_resource')
      if (!controller.signal.aborted) nodeFileBefore.value = value.text
    } catch (error) {
      if (!controller.signal.aborted) {
        console.debug('[Abele node tools] File approval preview unavailable', error)
        nodeFilePreviewError.value = error instanceof Error ? error.message : String(error)
      }
    }
  },
  { immediate: true }
)
</script>
