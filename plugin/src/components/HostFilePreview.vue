<template>
  <Modal :title="path" size="tall" :can-close="() => !saving" @close="emit('close')">
    <Input
      v-if="save"
      v-model="draft"
      as-text-area
      :rows="16"
      :aria-label="path"
      :disabled="saving"
    />
    <pre v-else tabindex="0">{{ text }}</pre>
    <div v-if="error" role="alert">{{ error }}</div>
    <template v-if="save" #footer>
      <Button
        :text="t('settings.GithubConnectionEditor.save.1509f561')"
        :disabled="saving || draft === text"
        @click="saveDraft"
      />
    </template>
  </Modal>
</template>

<script setup lang="ts">
import Modal from './obsidian/Modal.vue'
import Input from './obsidian/Input.vue'
import Button from './obsidian/Button.vue'
import { t } from '@/i18n'
import { ref } from 'vue'
const props = defineProps<{ path: string; text: string; save?: (text: string) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()
const draft = ref(props.text)
const saving = ref(false)
const error = ref('')
async function saveDraft() {
  if (!props.save || saving.value || draft.value === props.text) return
  saving.value = true
  error.value = ''
  try {
    await props.save(draft.value)
    emit('close')
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure)
  } finally {
    saving.value = false
  }
}
</script>
