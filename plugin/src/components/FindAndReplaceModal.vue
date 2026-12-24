<template>
  <ObsidianModal
    size="wide"
    :title="t('screens.replace.title')"
    @close="emit('close')"
    @expose-id="setScrollContainer"
  >
    <div class="abele-sar-fm-modal">
      <Setting heading :name="t('screens.replace.which')" :desc="t('screens.replace.whichDesc')" />
      <div class="abele-sar-fm-modal__criteria">
        <CriterionView
          v-for="criterion in criteria"
          :key="criterion.id"
          :criterion="criterion"
          @remove="removeCriterion(criterion.id)"
        />
        <ObsidianButton
          quiet
          icon="plus"
          :text="t('screens.replace.addCondition')"
          :tooltip="t('screens.replace.addConditionTip')"
          class="abele-sar-fm-modal__add-button"
          @click="addCriterion"
        />
      </div>
      <ReplacementPreviewPanel
        class-prefix="abele-sar-fm-modal"
        :replacements="replacements"
        :results="searchResults"
        :preview-label="t('screens.replace.search')"
        :use-in-ai-disabled="!searchResults.length"
        :scroll-container="scrollContainer"
        :inline-actions="false"
        @add-replacement="addReplacement"
        @remove-replacement="removeReplacement"
        @preview="search"
        @replace="replace"
        @send-to-agent="sendToAgent"
        @go-to-note="goToNote"
        @replace-one="replaceOne"
        @remove-result="removeSearchResult"
      />
    </div>
    <template #footer>
      <ObsidianButton
        quiet
        :text="t('screens.replace.useAi')"
        :tooltip="t('screens.replace.useAiTip')"
        :disabled="!searchResults.length"
        @click="sendToAgent"
      />
      <ObsidianButton
        :text="t('screens.replace.search')"
        :tooltip="t('screens.replace.searchTip')"
        :accent="!searchResults.length"
        @click="search"
      />
      <ObsidianButton
        v-if="searchResults.length"
        :text="t('screens.replace.replaceIn', { count: searchResults.length })"
        :tooltip="t('screens.replace.replaceTip')"
        accent
        @click="replace"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { ref } from 'vue'
import { TFile } from 'obsidian'
import { Criterion } from '@/entities/Criterion'
import { GlobalStore } from '@/stores/GlobalStore'
import { useReplacementPreview } from '@/composables/useReplacementPreview'
import ObsidianModal from './obsidian/Modal.vue'
import ObsidianButton from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'
import CriterionView from './Criterion.vue'
import ReplacementPreviewPanel from './ReplacementPreviewPanel.vue'

const emit = defineEmits<{ close: [] }>()
const scrollContainer = ref<HTMLElement | null>(null)
const setScrollContainer = (_id: string, body: HTMLElement) => {
  scrollContainer.value = body.closest('.modal-content')?.parentElement
}
const criteria = ref<Criterion[]>([new Criterion()])
const addCriterion = () => criteria.value.push(new Criterion())
const removeCriterion = (id: string) => {
  criteria.value = criteria.value.filter((criterion) => criterion.id !== id)
}
const {
  replacements,
  searchResults,
  addReplacement,
  removeReplacement,
  previewFiles,
  replaceOne,
  replace,
  removeSearchResult,
} = useReplacementPreview()
const search = () =>
  previewFiles(GlobalStore.getInstance().app.vault.getMarkdownFiles(), criteria.value)

const sendToAgent = () => {
  const { app } = GlobalStore.getInstance()
  const files = searchResults.value
    .map((result) => app.vault.getAbstractFileByPath(result.oldPath))
    .filter((file): file is TFile => file instanceof TFile)
  void import('@/helpers/useFilesInAgent').then((module) => module.useFilesInAgent(files))
  emit('close')
}
const goToNote = (path: string) => {
  const { app } = GlobalStore.getInstance()
  const file = app.vault.getAbstractFileByPath(path)
  if (file instanceof TFile) {
    void app.workspace.getLeaf().openFile(file)
    emit('close')
  }
}
</script>

<style lang="scss">
.abele-sar-fm-modal__criteria {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  margin-bottom: var(--size-4-6);
}

.abele-sar-fm-modal .abele-sar-fm-modal__add-button {
  align-self: flex-start;
  margin-top: var(--size-2-2);
}
</style>
