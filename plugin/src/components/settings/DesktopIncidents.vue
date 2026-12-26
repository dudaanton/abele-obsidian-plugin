<template>
  <Section v-if="rows.length" :title="t('settings.desktopIncidents.title')">
    <template #actions>
      <Button
        :text="t('settings.desktopIncidents.copy')"
        :tooltip="t('settings.desktopIncidents.copy')"
        @click="copyDetails"
      />
    </template>
    <Setting v-for="row in rows" :key="row.at" :name="row.title" :desc="row.description" />
  </Section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { currentLocale, formatDate, formatNumber, t } from '@/i18n'
import type { DesktopIncident } from '@/diagnostics/healthRecords'
import Button from '../obsidian/Button.vue'
import Section from '../obsidian/Section.vue'
import Setting from '../obsidian/Setting.vue'

const props = defineProps<{ incidents: DesktopIncident[] }>()
const reasonKeys = {
  crashed: 'settings.desktopIncidents.crashed',
  oom: 'settings.desktopIncidents.oom',
  'abnormal-exit': 'settings.desktopIncidents.abnormal',
  'memory-eviction': 'settings.desktopIncidents.evicted',
  killed: 'settings.desktopIncidents.killed',
  gpu: 'settings.desktopIncidents.gpu',
} as const

const number = (value: number) =>
  formatNumber(value, currentLocale().format, { maximumFractionDigits: 0 })
const memory = (bytes: number | null) =>
  bytes === null
    ? t('settings.desktopIncidents.unavailable')
    : t('settings.desktopIncidents.mib', { value: number(bytes / 1048576) })

const rows = computed(() =>
  props.incidents.map(({ at, reason, recovered, sample, contentsId }) => {
    const time = formatDate(new Date(at), currentLocale().format, {
      dateStyle: 'medium',
      timeStyle: 'medium',
    })
    const likelyOom =
      (reason === 'crashed' || reason === 'abnormal-exit') &&
      sample?.contentsId !== undefined &&
      sample.contentsId === contentsId &&
      at - sample.at <= 120_000 &&
      sample.heapUsed !== null &&
      sample.heapLimit !== null &&
      sample.heapLimit > 0 &&
      sample.heapUsed / sample.heapLimit >= 0.7
    const reasonKey = likelyOom ? 'settings.desktopIncidents.likelyOom' : reasonKeys[reason]
    const title = t('settings.desktopIncidents.when', { time, reason: t(reasonKey) })
    const summary = sample
      ? t('settings.desktopIncidents.sample', {
          used: memory(sample.heapUsed),
          limit: memory(sample.heapLimit),
          working: number(sample.working),
          age: number((at - sample.at) / 1000),
        })
      : t('settings.desktopIncidents.noSample')
    const description =
      reason === 'gpu'
        ? summary
        : [
            summary,
            recovered
              ? t('settings.desktopIncidents.recovered')
              : t('settings.desktopIncidents.unconfirmed'),
          ].join(' · ')
    return { at, title, description, sample }
  })
)

async function copyDetails() {
  const details = rows.value
    .map(({ title, description, sample }) => {
      if (!sample) return [title, description].join('\n')
      const extra = t('settings.desktopIncidents.details', {
        tabs: number(sample.tabs),
        branches: number(sample.branches),
        largest: number(sample.largestBytes),
        privateMemory: memory(sample.privateKiB === null ? null : sample.privateKiB * 1024),
        action: sample.action,
        age: number(sample.ageMs / 1000),
      })
      return [title, description, extra].join('\n')
    })
    .join('\n\n')
  try {
    await navigator.clipboard.writeText(details)
  } catch {
    // Clipboard access may be unavailable in the host.
  }
}
</script>
