<template>
  <ObsidianModal :title="t('screens.toggl.title')" @close="emit('close')">
    <div class="abele-migrate-toggl-modal">
      <!-- What to import, until it is imported: then the window is the report alone. -->
      <template v-if="!migrating && !completed">
        <Setting :name="t('screens.toggl.token')" :desc="t('screens.toggl.tokenDesc')">
          <Input v-model="apiToken" password :placeholder="t('screens.toggl.tokenPlaceholder')" />
        </Setting>
        <Setting :name="t('screens.toggl.period')" :desc="t('screens.toggl.periodDesc')">
          <PeriodSelector v-model:start="periodStart" v-model:end="periodEnd" />
        </Setting>
      </template>

      <RunReport
        v-if="migrating || completed"
        class="abele-migrate-toggl-modal__report"
        :running="migrating"
        :finished="completed"
        :status="statusText"
        :percent="progressPercent"
        :facts="facts"
        :errors="result.errors"
      />
    </div>
    <template #footer>
      <template v-if="completed">
        <ObsidianButton
          :text="t('screens.common.back')"
          :tooltip="t('screens.toggl.backTip')"
          @click="completed = false"
        />
        <ObsidianButton
          :text="t('screens.common.done')"
          :tooltip="t('screens.common.closeWindow')"
          accent
          @click="emit('close')"
        />
      </template>
      <ObsidianButton
        v-else
        :text="t('screens.common.importing')"
        :tooltip="t('screens.toggl.importTip')"
        accent
        :loading="migrating"
        :disabled="migrating || !apiToken"
        @click="startMigration"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import ObsidianModal from './obsidian/Modal.vue'
import ObsidianButton from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'
import Input from './obsidian/Input.vue'
import PeriodSelector from './obsidian/PeriodSelector.vue'
import RunReport from './obsidian/RunReport.vue'
import { computed, ref } from 'vue'
import { migrateFromToggl, type TogglMigrationResult } from '@/commands/migrateFromToggl'
import dayjs from 'dayjs'

const emit = defineEmits<{
  (e: 'close'): void
}>()

const apiToken = ref('')
const periodStart = ref<dayjs.Dayjs>(dayjs().startOf('month'))
const periodEnd = ref<dayjs.Dayjs>(dayjs().endOf('month'))

const migrating = ref(false)
const completed = ref(false)
const statusText = ref('')
const progressPercent = ref(0)

const result = ref<TogglMigrationResult>({
  entriesCreated: 0,
  notesCreated: 0,
  skipped: 0,
  errors: [],
})

const facts = computed(() =>
  [
    { label: t('screens.toggl.entries'), value: result.value.entriesCreated },
    { label: t('screens.toggl.notes'), value: result.value.notesCreated },
    { label: t('screens.common.skipped'), value: result.value.skipped },
  ].filter((fact) => fact.value)
)

const startMigration = async () => {
  migrating.value = true
  completed.value = false
  statusText.value = t('screens.common.starting')
  progressPercent.value = 0
  result.value = { entriesCreated: 0, notesCreated: 0, skipped: 0, errors: [] }

  result.value = await migrateFromToggl(
    apiToken.value.trim(),
    periodStart.value,
    periodEnd.value,
    (progress) => {
      statusText.value = progress.stage
      progressPercent.value = progress.percent
      result.value = { ...progress.result }
    }
  )

  migrating.value = false
  completed.value = true
  statusText.value = result.value.errors.length
    ? t('screens.firefly.withErrors', { count: result.value.errors.length })
    : t('screens.toggl.imported')
  progressPercent.value = 100
}
</script>

<style lang="scss">
.abele-migrate-toggl-modal__report {
  margin-top: var(--size-4-4);
}
</style>
