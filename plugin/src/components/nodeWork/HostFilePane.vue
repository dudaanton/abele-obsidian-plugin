<template>
  <div ref="root" class="abele-node-main" data-host-file-tab>
    <div v-if="changed" role="status">{{ t('streamB.changedSinceYouLooked.be7af5', path) }}</div>
    <div v-if="error" role="alert"><NodeErrorText :error="error" /></div>
    <Button
      v-if="file.save"
      :text="t('settings.GithubConnectionEditor.save.1509f561')"
      :disabled="saving || changed || draft === saved"
      @click="saveDraft"
    />
    <div v-if="!file.initial" role="status">{{ t('streamB.binaryFileNoTextPreview.6018e8') }}</div>
    <GithubCode
      v-else
      :text="draft"
      :path="path.replaceAll('\\', '/')"
      :range="range"
      :line-offset="lineOffset"
      :editable="!!file.save && !saving"
      @change="draft = $event"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { t } from '@/i18n'
import { presentUiError } from '@/i18n/streamBErrors'
import type { HostFileTab } from '@/node/hostFileTab'
import NodeErrorText from '../NodeErrorText.vue'
import GithubCode from '../github/GithubCode.vue'
import Button from '../obsidian/Button.vue'

const { file } = defineProps<{ file: HostFileTab }>()
const { path } = file
const saved = ref(file.initial?.text ?? '')
const draft = ref(saved.value)
const error = ref('')
const saving = ref(false)
const changed = ref(false)
let version = file.initial?.version
const lineOffset = (file.initial?.offset ?? 1) - 1
const range = computed(() => {
  if (!file.line) return undefined
  const start = file.line - lineOffset
  const lines = draft.value.split('\n').length
  if (start >= 1 && start <= lines)
    return { start, end: Math.min(lines, (file.endLine ?? file.line) - lineOffset) }
  return undefined
})
async function refresh() {
  if (!file.initial || saving.value) return
  try {
    const current = await file.read()
    if (saving.value) return
    changed.value = current.version !== version
  } catch (failure) {
    error.value = presentUiError(failure)
  }
}
async function saveDraft() {
  if (!file.save || saving.value || changed.value || draft.value === saved.value) return
  saving.value = true
  error.value = ''
  try {
    const text = draft.value
    version = await file.save(text)
    saved.value = text
  } catch (failure) {
    error.value = presentUiError(failure)
  } finally {
    saving.value = false
  }
  await refresh()
}
const rootWindow = ref<Window>()
const root = ref<HTMLElement>()
const refreshOnFocus = () => void refresh()
onMounted(() => {
  rootWindow.value = root.value?.ownerDocument.defaultView ?? undefined
  rootWindow.value?.addEventListener('focus', refreshOnFocus)
})
onUnmounted(() => rootWindow.value?.removeEventListener('focus', refreshOnFocus))
</script>
