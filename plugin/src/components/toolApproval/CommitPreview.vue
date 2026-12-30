<template>
  <p>{{ params.message }}</p>
  <p v-if="commitPreviewError" role="status" :title="commitPreviewError">
    {{ nodeErrorWords(commitPreviewError) }}
  </p>
  <p v-if="patchTimedOut" role="status">{{ timedOutWords }}</p>
  <Button
    v-if="commitPreviewError || patchTimedOut"
    data-node-commit-refresh
    class="abele-tool-approval__refresh"
    :text="t('node.commit.refresh')"
    :disabled="disabled"
    @click="commitRefresh++"
  />
  <p v-if="!commitPreview && !commitPreviewError">{{ t('kit.loading') }}</p>
  <template v-if="commitPreview && !commitPreviewError">
    <p>{{ t('node.files.fileCount', { count: commitPreview.files.length }) }}</p>
    <Disclosure
      v-for="file in commitPreview.files"
      :key="file.path"
      :label="file.path"
      :model-value="!!commitDiffs[file.path]"
      data-node-commit-diff
      @update:model-value="commitDiffs[file.path] = $event"
    >
      <p v-if="file.pending" data-node-commit-loading role="status">{{ t('kit.loading') }}</p>
      <p v-else-if="file.error">{{ nodeErrorDetails(file.error) }}</p>
      <pre v-else class="abele-tool-approval__code"><code>{{ file.patch }}</code></pre>
    </Disclosure>
  </template>
  <Disclosure v-model="originalOpen" :label="t('node.manager.evidence')">
    <pre
      class="abele-tool-approval__code"
    ><code>{{ JSON.stringify({ ...params, ...(commitPreviewError ? { preview_error: commitPreviewError } : {}) }, null, 2) }}</code></pre>
  </Disclosure>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import { nodeErrorDetails, nodeErrorWords } from '@/node/errorWords'
import Button from '../obsidian/Button.vue'
import Disclosure from '../obsidian/Disclosure.vue'
import type { useCommitPreview } from './useCommitPreview'

const props = defineProps<{
  preview: ReturnType<typeof useCommitPreview>
  params: Record<string, unknown>
  disabled?: boolean
}>()
const originalOpen = defineModel<boolean>('originalOpen', { required: true })
const { commitPreview, commitPreviewError, commitRefresh, commitDiffs } = props.preview
const timedOutWords = computed(() => nodeErrorWords('timed_out'))
const patchTimedOut = computed(() =>
  commitPreview.value?.files.some((file) => file.error === 'timed_out')
)
</script>
