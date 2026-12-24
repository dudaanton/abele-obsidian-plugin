<template>
  <ObsidianModal :title="t('screens.fields.title')" @close="emit('close')">
    <div class="abele-migrate-dvf-modal">
      <template v-if="!running && !result">
        <p class="abele-migrate-dvf-modal__intro">
          {{ intro[0] }}<code>key:: value</code>{{ intro[1] }}
        </p>
        <Setting :name="t('screens.common.tryFirst')" :desc="t('screens.fields.tryDesc')">
          <Checkbox :is-enabled="dryRun" @toggle="dryRun = !dryRun" />
        </Setting>
      </template>

      <!-- A try ends in a plain line, nothing having happened yet; only a real run gets its tick. -->
      <RunReport
        v-if="running || result"
        :running="running"
        :finished="!!result && !dryRunUsed && found"
        :status="status"
      >
        <ShortList
          v-if="result?.migratedPaths.length"
          :heading="dryRunUsed ? t('screens.fields.would') : t('screens.fields.changed')"
          icon="file"
          :items="result.migratedPaths.map(asRow)"
        />
        <ShortList
          v-if="result?.skippedPaths.length"
          :heading="t('screens.fields.left')"
          icon="file"
          :items="result.skippedPaths.map(asRow)"
        />
        <p v-if="found" class="abele-migrate-dvf-modal__note">
          {{ t('screens.fields.report') }}
        </p>
      </RunReport>
    </div>
    <template #footer>
      <template v-if="result && !running">
        <ObsidianButton
          v-if="dryRunUsed && result.migratedPaths.length"
          :text="t('screens.fields.move')"
          :tooltip="t('screens.fields.moveNowTip')"
          accent
          @click="moveForReal"
        />
        <ObsidianButton
          v-else
          :text="t('screens.common.done')"
          :tooltip="t('screens.common.closeWindow')"
          accent
          @click="emit('close')"
        />
      </template>
      <ObsidianButton
        v-else
        :text="dryRun ? t('screens.common.try') : t('screens.fields.move')"
        :tooltip="dryRun ? t('screens.fields.tryTip') : t('screens.fields.moveTip')"
        accent
        :loading="running"
        :disabled="running"
        @click="run"
      />
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref } from 'vue'
import ObsidianModal from './obsidian/Modal.vue'
import ObsidianButton from './obsidian/Button.vue'
import Setting from './obsidian/Setting.vue'
import Checkbox from './obsidian/Checkbox.vue'
import RunReport from './obsidian/RunReport.vue'
import ShortList from './obsidian/ShortList.vue'
import {
  migrateDataviewFields,
  type MigrateDataviewFieldsResult,
} from '@/commands/migrateDataviewFields'

const emit = defineEmits<{ (e: 'close'): void }>()

/** The sentence either side of the sample field, which stands in code letters. */
const intro = t('screens.fields.intro', { code: '\n' }).split('\n')

const dryRun = ref(true)
const running = ref(false)
const result = ref<MigrateDataviewFieldsResult | null>(null)
const dryRunUsed = ref(true)

const found = computed(
  () => !!result.value && !!(result.value.migratedPaths.length || result.value.skippedPaths.length)
)

const status = computed(() => {
  if (running.value) return t('screens.fields.reading')
  if (!result.value) return ''
  if (!found.value) return t('screens.fields.none')
  return dryRunUsed.value ? t('screens.fields.tried') : t('screens.fields.moved')
})

const asRow = (path: string) => ({
  title: path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, ''),
  meta: path.slice(0, Math.max(0, path.lastIndexOf('/'))) || undefined,
})

/** After a try, the same run with writing on. */
function moveForReal() {
  dryRun.value = false
  void run()
}

async function run() {
  running.value = true
  result.value = null
  dryRunUsed.value = dryRun.value

  try {
    result.value = await migrateDataviewFields(dryRun.value)
  } finally {
    running.value = false
  }
}
</script>

<style lang="scss">
.abele-migrate-dvf-modal__intro {
  margin: 0 0 var(--size-4-2);
  color: var(--text-muted);
}

.abele-migrate-dvf-modal__note {
  margin: 0;
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
}
</style>
