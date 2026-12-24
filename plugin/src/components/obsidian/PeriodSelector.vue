<template>
  <div ref="testComponentRoot" class="abele-period-selector">
    <ObsidianIcon icon="chevron-left" :tooltip="t('kit.previousMonth')" @click="previousMonth" />
    <!-- The title takes the width of the year's longest month, so the arrows stay where they are
         while paging; every month's label sits unseen in the same cell to hold it. -->
    <span class="abele-period-selector__slot">
      <ObsidianIcon
        class="abele-period-selector__title"
        :text-right="label"
        :tooltip="t('kit.dateRange')"
        @click="pickerOpen = true"
      />
      <ObsidianIcon
        v-for="month in months"
        :key="month"
        class="clickable-icon abele-period-selector__title abele-period-selector__sizer"
        :text-right="month"
        aria-hidden="true"
        tabindex="-1"
      />
    </span>
    <ObsidianIcon icon="chevron-right" :tooltip="t('kit.nextMonth')" @click="nextMonth" />

    <DateRangePickerModal
      v-if="pickerOpen"
      :initial-from="start"
      :initial-to="end"
      @apply="onApply"
      @reset="onReset"
      @cancel="pickerOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { registerTestComponent } from '@/testing/componentAccess'
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { streamBDate } from '@/i18n/streamBDate'
import ObsidianIcon from './Icon.vue'
import DateRangePickerModal from '../DateRangePickerModal.vue'

const start = defineModel<dayjs.Dayjs>('start', { required: true })
const end = defineModel<dayjs.Dayjs>('end', { required: true })

const emit = defineEmits<{
  'custom-applied': []
  'custom-reset': []
}>()

const selectedMonth = ref(dayjs().month())
const selectedYear = ref(dayjs().year())
const customFrom = ref<dayjs.Dayjs | null>(null)
const customTo = ref<dayjs.Dayjs | null>(null)
const pickerOpen = ref(false)

const isCustomRange = computed(() => customFrom.value !== null && customTo.value !== null)

const label = computed(() => {
  if (isCustomRange.value) {
    const from = streamBDate(customFrom.value, 'MMM D, YYYY')
    const to = streamBDate(customTo.value, 'MMM D, YYYY')
    return `${from} — ${to}`
  }
  return streamBDate(dayjs().year(selectedYear.value).month(selectedMonth.value), 'MMMM YYYY')
})

const months = computed(() =>
  Array.from({ length: 12 }, (_, m) =>
    streamBDate(dayjs().year(selectedYear.value).month(m), 'MMMM YYYY')
  )
)

const computedStart = computed(() =>
  isCustomRange.value
    ? customFrom.value
    : dayjs().year(selectedYear.value).month(selectedMonth.value).startOf('month')
)
const computedEnd = computed(() =>
  isCustomRange.value
    ? customTo.value
    : dayjs().year(selectedYear.value).month(selectedMonth.value).endOf('month')
)

watch(
  [computedStart, computedEnd],
  ([s, e]) => {
    start.value = s
    end.value = e
  },
  { immediate: true }
)

function previousMonth() {
  customFrom.value = null
  customTo.value = null
  if (selectedMonth.value === 0) {
    selectedMonth.value = 11
    selectedYear.value -= 1
  } else {
    selectedMonth.value -= 1
  }
}

function nextMonth() {
  customFrom.value = null
  customTo.value = null
  if (selectedMonth.value === 11) {
    selectedMonth.value = 0
    selectedYear.value += 1
  } else {
    selectedMonth.value += 1
  }
}

function onApply(range: { from: dayjs.Dayjs; to: dayjs.Dayjs }) {
  customFrom.value = range.from
  customTo.value = range.to
  pickerOpen.value = false
  emit('custom-applied')
}

function onReset() {
  customFrom.value = null
  customTo.value = null
  selectedMonth.value = dayjs().month()
  selectedYear.value = dayjs().year()
  pickerOpen.value = false
  emit('custom-reset')
}

registerTestComponent()
</script>

<style lang="scss">
.abele-period-selector {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--size-4-2);
}

.abele-period-selector__slot {
  display: grid;
  min-width: 0;
}
.abele-period-selector__title {
  grid-area: 1 / 1;
  min-width: 0;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}
.abele-period-selector__sizer {
  /* Its whole label counts, so the cell is as wide as the longest month. */
  min-width: max-content;
  visibility: hidden;
  pointer-events: none;
}
</style>
