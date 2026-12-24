<template>
  <Section :title="t('screens.forge.title')">
    <Input
      v-model="draft.body"
      as-text-area
      :rows="3"
      :aria-label="t('screens.forge.comment')"
      :placeholder="t('screens.forge.write')"
      :disabled="draft.busy || draft.uncertain"
    />
    <div class="modal-button-container">
      <Button
        :text="t('screens.forge.commentAction')"
        :tooltip="t('screens.forge.commentTip')"
        :disabled="draft.busy || draft.uncertain || !draft.body.trim()"
        @click="comment"
      />
      <Button
        v-if="pull && open && head"
        :text="t('screens.forge.merge')"
        :tooltip="t('screens.forge.mergeTip')"
        :disabled="draft.busy || draft.uncertain"
        @click="confirming = true"
      />
    </div>
    <p v-if="pull" class="setting-item-description">
      {{ t('screens.forge.noThreads') }}
    </p>
    <p v-if="draft.error" role="alert">{{ draft.error }}</p>
    <ConfirmModal
      v-if="confirming"
      :title="t('screens.forge.mergeTitle')"
      :message="t('screens.forge.mergeAsk', { number: String(number), head: String(head) })"
      :confirm-text="t('screens.forge.merge')"
      :confirm-tooltip="t('screens.forge.mergeConfirmTip')"
      @close="confirming = false"
      @confirm="merge"
    />
  </Section>
</template>
<script setup lang="ts">
import { t } from '@/i18n'
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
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
const confirming = ref(false)
// The answer may come after the box that sent has closed. Every open box shows the new comment,
// and one opened later catches up.
const refresh = () => {
  const at = draft.value
  if (at.refreshed === at.sent) return
  at.refreshed = at.sent
  emit('refresh')
}
onMounted(refresh)
watch(
  () => [draft.value, draft.value.sent] as const,
  ([at, sent], [before, sentBefore]) => {
    if (at !== before) return refresh()
    if (sent === sentBefore) return
    at.refreshed = sent
    emit('refresh')
  }
)
onBeforeUnmount(() => {
  // The warning has been on screen: whoever opens the box again may write, and still reads it.
  draft.value.uncertain = false
})
async function send(operation: () => Promise<void>, sent?: string) {
  const at = draft.value
  if (at.busy || at.uncertain) return
  at.busy = true
  at.error = ''
  try {
    await operation()
    // Also when the box has closed meanwhile, or the sent text would be there to send again.
    if (sent !== undefined && at.body === sent) at.body = ''
    at.sent++
  } catch (problem) {
    at.error = problem instanceof Error ? problem.message : String(problem)
    at.uncertain = problem instanceof ForgejoUnknownWrite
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
