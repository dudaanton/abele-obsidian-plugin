<template>
  <ObsidianModal
    :title="t('screens.excalidraw.title')"
    phone-sheet
    close-in-footer
    modal-class="abele-excalidraw-migration"
    @close="emit('close')"
  >
    <div class="abele-excalidraw-migration__body">
      <!-- Before: how many, and what will happen to them. Then the window is the report alone. -->
      <p v-if="!running && !report && !failure" class="abele-excalidraw-migration__message">
        {{ question }}
      </p>
      <RunReport
        v-else
        :running="running"
        :finished="!!report || !!failure"
        :percent="percent"
        :status="status"
        :facts="facts"
        :errors="errors"
      >
        <ShortList
          v-if="lost.length"
          :heading="t('screens.excalidraw.lost')"
          :items="lost"
          icon="circle-slash"
        />
        <ShortList
          v-if="results.length"
          :heading="t('screens.excalidraw.drawings')"
          :items="results"
          icon="workflow"
        />
      </RunReport>
    </div>
    <template #footer>
      <Button
        v-if="report || failure || !drawings.length"
        data-abele-dismiss
        :text="t('screens.common.done')"
        :tooltip="t('screens.common.closeWindow')"
        accent
        @click="emit('close')"
      />
      <template v-else>
        <Button
          :text="t('kit.cancel')"
          :tooltip="t('screens.removeCopy.cancelTip')"
          :disabled="running"
          @click="emit('close')"
        />
        <Button
          :text="t('screens.excalidraw.migrate', { count: drawings.length })"
          :tooltip="t('screens.excalidraw.migrateTip')"
          accent
          :loading="running"
          :disabled="running"
          @click="start"
        />
      </template>
    </template>
  </ObsidianModal>
</template>

<script setup lang="ts">
/**
 * Every Excalidraw drawing in the vault made into a canvas: asks first with how many there are,
 * shows where it is while it works, then says what came of it — the counts, what failed and why,
 * what of the drawings the canvases could not carry, and the canvases made.
 */
import { t } from '@/i18n'
import { errorWords, saidWords } from '@/i18n/saidWords'
import { computed, ref } from 'vue'
import ObsidianModal from './obsidian/Modal.vue'
import Button from './obsidian/Button.vue'
import { lossLabel, reasonLabel } from '@/i18n/excalidrawLosses'
import RunReport from './obsidian/RunReport.vue'
import ShortList from './obsidian/ShortList.vue'
import type { MigrationReport } from '@/canvas/excalidraw/migrate'

const props = defineProps<{
  /** The drawings found, by path. */
  drawings: string[]
  run: (onProgress: (done: number, total: number) => void) => Promise<MigrationReport>
  /** A report to show straight away, without asking: for the design catalogue and tests. */
  initialReport?: MigrationReport
}>()
const emit = defineEmits<{ (e: 'close'): void }>()

const running = ref(false)
const failure = ref('')
const done = ref(0)
const report = ref<MigrationReport | null>(props.initialReport ?? null)

const question = computed(() =>
  props.drawings.length
    ? t('screens.excalidraw.question', { count: props.drawings.length })
    : t('screens.excalidraw.noneFound')
)
const percent = computed(() =>
  props.drawings.length ? Math.round((done.value / props.drawings.length) * 100) : 0
)
const status = computed(() =>
  failure.value
    ? t('screens.excalidraw.stopped')
    : report.value
      ? report.value.failed
        ? t('screens.excalidraw.partly', {
            done: report.value.migrated,
            total: report.value.files.length,
          })
        : t('screens.excalidraw.complete')
      : t('screens.excalidraw.migrating', { done: done.value, total: props.drawings.length })
)
const facts = computed(() =>
  report.value
    ? [
        { label: t('screens.excalidraw.migrated'), value: report.value.migrated, always: true },
        { label: t('screens.common.skipped'), value: report.value.skipped },
        { label: t('screens.common.failed'), value: report.value.failed },
        {
          label: t('screens.excalidraw.rewritten'),
          value: report.value.files.reduce(
            (total, file) => total + (file.references?.rewritten ?? 0),
            0
          ),
        },
      ].filter((f) => f.value || 'always' in f)
    : []
)
const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const statusLabel = (status: MigrationReport['files'][number]['status']) =>
  t(
    status === 'migrated'
      ? 'screens.excalidraw.statusMigrated'
      : status === 'skipped'
        ? 'screens.excalidraw.statusSkipped'
        : 'screens.excalidraw.statusFailed'
  )
const folder = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const errors = computed(() =>
  failure.value
    ? [failure.value]
    : (report.value?.files ?? [])
        .filter((f) => f.status === 'failed')
        .map((f) => `${name(f.source)}: ${f.reason ?? t('screens.excalidraw.statusFailed')}`)
        .concat(
          (report.value?.files ?? []).flatMap((f) =>
            (f.references?.files ?? [])
              .filter((file) => file.error)
              .map((file) => `${file.path}: ${saidWords(file.error ?? '')}`)
          )
        )
)
/** Each kind of loss once, with how many items of it and in how many drawings. */
const lost = computed(() => {
  const kinds = new Map<string, { count: number; files: number }>()
  for (const file of report.value?.files ?? [])
    for (const loss of file.losses) {
      const k = kinds.get(loss.what) ?? { count: 0, files: 0 }
      kinds.set(loss.what, { count: k.count + loss.count, files: k.files + 1 })
    }
  return [...kinds]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([title, k]) => ({
      title: lossLabel(title),
      meta: t('screens.excalidraw.inDrawings', { items: k.count, count: k.files }),
    }))
})
const results = computed(() =>
  (report.value?.files ?? []).map((f) => ({
    title: name(f.source),
    meta: [
      folder(f.source),
      statusLabel(f.status),
      f.target,
      f.losses.map((loss) => `${lossLabel(loss.what)} ×${loss.count}`).join('; '),
      reasonLabel(f.reason),
      f.references ? t('screens.excalidraw.refs', { count: f.references.rewritten }) : '',
    ]
      .filter(Boolean)
      .join(' · '),
  }))
)

async function start(): Promise<void> {
  running.value = true
  try {
    report.value = await props.run((n) => (done.value = n))
  } catch (error) {
    failure.value = errorWords(error)
    console.debug('[Abele] Excalidraw migration stopped', error)
  } finally {
    running.value = false
  }
}
</script>

<style lang="scss">
.abele-excalidraw-migration__message {
  margin: 0;
}

.abele-excalidraw-migration__body {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-3);
}
</style>
