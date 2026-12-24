<template>
  <Section title="Conversation actions">
    <Input
      v-model="draft.body"
      as-text-area
      :rows="3"
      aria-label="Comment"
      placeholder="Write a comment"
      :disabled="draft.busy || uncertain"
    />
    <div class="modal-button-container">
      <Button
        text="Comment"
        tooltip="Post this comment to the service"
        :disabled="draft.busy || uncertain || !draft.body.trim()"
        @click="comment"
      />
      <Button
        v-if="pull && open && head"
        text="Merge"
        tooltip="Review and confirm merging this exact pull request head"
        :disabled="draft.busy || uncertain"
        @click="confirming = true"
      />
    </div>
    <p v-if="pull" class="setting-item-description">
      Threaded review replies are not available for this service API. Use Open in browser for those
      conversations.
    </p>
    <p v-if="error" role="alert">{{ error }}</p>
    <ConfirmModal
      v-if="confirming"
      title="Merge pull request"
      :message="`Merge pull request #${number} at ${head}? The branch will be kept.`"
      confirm-text="Merge"
      confirm-tooltip="Merge this exact head without deleting its branch"
      @close="confirming = false"
      @confirm="merge"
    />
  </Section>
</template>
<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue'
import Section from '../obsidian/Section.vue'
import Input from '../obsidian/Input.vue'
import Button from '../obsidian/Button.vue'
import ConfirmModal from '../obsidian/ConfirmModal.vue'
import { ForgejoUnknownWrite } from '@/forge/forgejoClient'
import { commentDraft } from '@/forge/commentDrafts'
const props = defineProps<{
  writer: {
    comment(index: number, body: string): Promise<void>
    merge(index: number, head: string): Promise<void>
  }
  /** Which item the text belongs to; the box can close and open again without losing it. */
  draftKey: string
  number: number
  head?: string
  open: boolean
  pull: boolean
}>()
const emit = defineEmits<{ (e: 'refresh'): void }>()
const draft = computed(() => commentDraft(props.draftKey))
const error = ref(''),
  confirming = ref(false),
  uncertain = ref(false)
let active = true
onBeforeUnmount(() => {
  active = false
})
async function send(operation: () => Promise<void>, sent?: string) {
  const at = draft.value
  if (at.busy || uncertain.value) return
  at.busy = true
  error.value = ''
  try {
    await operation()
    // Also when the box has closed meanwhile, or the sent text would be there to send again.
    if (sent !== undefined && at.body === sent) at.body = ''
    if (active) emit('refresh')
  } catch (problem) {
    if (active) {
      error.value = problem instanceof Error ? problem.message : String(problem)
      uncertain.value = problem instanceof ForgejoUnknownWrite
    }
  } finally {
    at.busy = false
  }
}
const comment = () => {
  const text = draft.value.body
  return send(() => props.writer.comment(props.number, text), text)
}
const merge = () => {
  confirming.value = false
  return send(() => props.writer.merge(props.number, props.head))
}
</script>
