<template>
  <div class="abele-datetime-picker">
    <Calendar :selected-date="selectedDate" show-tasks @date-selected="onDateSelected" />

    <Section
      v-if="selectedDate && tasksForDay.length"
      :title="t('area.scheduledTasks')"
      class="abele-datetime-picker__tasks-preview"
    >
      <div v-for="task in tasksForDay" :key="task.id" class="abele-datetime-picker__task-item">
        <span v-if="getTaskTimeForDay(task)" class="abele-datetime-picker__task-time">
          {{ getTaskTimeForDay(task) }}
        </span>
        <ObsidianMarkdown
          class="abele-datetime-picker__task-title"
          trusted
          :text="task.title || task.taskName"
          :file-path="task.taskPath"
        />
      </div>
    </Section>

    <Setting :name="t('area.timeOptional')">
      <div class="abele-datetime-picker__time">
        <div class="abele-datetime-picker__time-input-row">
          <Input
            v-model="timeDisplay"
            :aria-label="t('area.timeOptional')"
            placeholder="HH:mm"
            maxlength="5"
            @beforeinput="onTimeBeforeInput"
          />
          <ObsidianIcon
            icon="clock"
            :tooltip="t('area.chooseTime')"
            @click="nativeTimeInput?.showPicker()"
          />
          <Input
            ref="nativeTimeInput"
            type="time"
            class="abele-datetime-picker__time-native"
            :model-value="parseTime(timeDisplay) ?? ''"
            tabindex="-1"
            aria-hidden="true"
            @update:model-value="setTime($event || null)"
          />
        </div>
        <div class="abele-datetime-picker__time-choices">
          <ObsidianIcon
            v-for="time in timeChoices"
            :key="time"
            :text-right="time"
            with-bg
            :active="timeDisplay === time"
            :tooltip="t('area.setTimeValue', { value: time })"
            @click="setTime(timeDisplay === time ? null : time)"
          />
        </div>
      </div>
    </Setting>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { ref, computed, unref } from 'vue'
import dayjs from 'dayjs'
import Calendar from './Calendar.vue'
import ObsidianIcon from './obsidian/Icon.vue'
import Input from './obsidian/Input.vue'
import Section from './obsidian/Section.vue'
import Setting from './obsidian/Setting.vue'
import ObsidianMarkdown from './obsidian/Markdown.vue'
import { GlobalStore } from '@/stores/GlobalStore'
import { AbeleConfig } from '@/services/AbeleConfig'
import { Task } from '@/entities/Task'
import { TasksList } from '@/entities/TasksList'
import { DATE_FORMAT } from '@/constants/dates'

const props = defineProps<{
  initialDate?: dayjs.Dayjs
  initialTime?: string | null
}>()

const emit = defineEmits<{
  (e: 'confirm', result: { date: dayjs.Dayjs; time: string | null }): void
  (e: 'clear'): void
  (e: 'cancel'): void
}>()

const selectedDate = ref<dayjs.Dayjs | undefined>(props.initialDate ?? dayjs())
const timeDisplay = ref<string>(props.initialTime ?? '')
const nativeTimeInput = ref<InstanceType<typeof Input> | null>(null)

const timeChoices = AbeleConfig.getInstance().tasksTimeChoices

const onDateSelected = (date: dayjs.Dayjs) => {
  selectedDate.value = date
}

const setTime = (time: string | null) => {
  timeDisplay.value = time ?? ''
}

const parseTime = (value: string): string | null => {
  // Digits alone are a time too: not every keyboard lets the colon be put in while typing.
  const match = value.match(/^(\d{1,2}):?(\d{2})$/)
  if (!match) return null
  const hours = parseInt(match[1], 10)
  const minutes = parseInt(match[2], 10)
  if (hours > 23 || minutes > 59) return null
  return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0')
}

/** The digits with their colon: `93` can only go on as 9:3…, there being no 93rd hour. */
const withColon = (digits: string): string => {
  const hours = Number(digits.slice(0, 2)) > 23 ? 1 : 2
  return digits.slice(0, hours) + ':' + digits.slice(hours, hours + 2)
}

// TODO: consider proper mask
const onTimeBeforeInput = (e: InputEvent) => {
  const el = e.target as HTMLInputElement

  // Allow deletion
  if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') return

  // A colon typed after the hour, unless there is one already
  if (e.data === ':') {
    const before = el.value.slice(0, el.selectionStart ?? 0)
    const after = el.value.slice(el.selectionEnd ?? 0)
    if (!/^\d{1,2}$/.test(before) || after.includes(':')) e.preventDefault()
    return
  }

  // Block non-digit input
  if (e.data && !/^\d+$/.test(e.data)) {
    e.preventDefault()
    return
  }

  // Auto-insert colon after 2nd digit
  if (e.data && /^\d$/.test(e.data)) {
    const pos = el.selectionStart ?? 0
    const current = el.value
    const before = current.slice(0, pos)
    const after = current.slice(el.selectionEnd ?? pos)
    const next = before + e.data + after

    // Auto-insert colon when typing produces 3+ digits without one
    const digitsInNext = next.replace(/[^\d]/g, '')
    if (digitsInNext.length >= 3 && !next.includes(':')) {
      e.preventDefault()
      const newVal = withColon(digitsInNext)
      el.value = newVal.slice(0, 5)
      timeDisplay.value = el.value
      el.setSelectionRange(pos + 2, pos + 2) // +2 for the inserted colon + typed digit
      return
    }

    // If we just typed the 2nd digit and there's no colon yet
    if (pos === 1 && !next.includes(':') && next.length >= 2) {
      e.preventDefault()
      const newVal = withColon(next)
      el.value = newVal.slice(0, 5)
      timeDisplay.value = el.value
      el.setSelectionRange(3, 3)
      return
    }

    // If cursor is at position 2 and next char is colon, skip over it
    if (pos === 2 && current[2] === ':') {
      e.preventDefault()
      el.setSelectionRange(3, 3)
      // Re-dispatch as if typed at position 3
      const newVal = current.slice(0, 3) + e.data + current.slice(4)
      el.value = newVal.slice(0, 5)
      timeDisplay.value = el.value
      el.setSelectionRange(4, 4)
      return
    }
  }
}

const getTaskTimeForDay = (task: Task): string | null => {
  if (!selectedDate.value) return null
  if (task.dateTime && task.date?.isSame(selectedDate.value, 'day')) {
    return task.dateTime.format('HH:mm')
  }
  if (task.dueTime && task.due?.isSame(selectedDate.value, 'day')) {
    return task.dueTime.format('HH:mm')
  }
  return null
}

const tasksForDay = computed(() => {
  if (!selectedDate.value) return []

  const { tasksList: tasksListRef } = GlobalStore.getInstance()
  const tasksList = unref(tasksListRef) as TasksList
  if (!tasksList) return []

  const dateStr = selectedDate.value.format(DATE_FORMAT)

  return Array.from(tasksList.tasks.values())
    .filter((t) => !t.taskNotFound && !t.completedAt && t.dates.includes(dateStr))
    .sort((a, b) => {
      const aTime = getTaskTimeForDay(a)
      const bTime = getTaskTimeForDay(b)
      if (aTime && bTime) return aTime.localeCompare(bTime)
      if (aTime) return -1
      if (bTime) return 1
      return 0
    })
})

/** A time begun and not finished is not saved as no time at all. */
const canConfirm = computed(
  () => !!selectedDate.value && (!timeDisplay.value || parseTime(timeDisplay.value) !== null)
)

const confirm = () => {
  if (!selectedDate.value || !canConfirm.value) return
  const time = timeDisplay.value ? parseTime(timeDisplay.value) : null
  emit('confirm', { date: selectedDate.value, time })
}

/** The dialog around it carries the buttons, in its pinned row. */
defineExpose({ confirm, canConfirm })
</script>

<style lang="scss">
.abele-datetime-picker {
  display: flex;
  flex-direction: column;
  gap: var(--p-spacing);
}

// The day's tasks are one more part of the column, as far from the calendar as the time is from
// them; a section's own space above it would push the form past a phone's sheet.
.abele-datetime-picker > .abele-datetime-picker__tasks-preview {
  margin-top: 0;
}

.abele-datetime-picker__tasks-preview {
  display: flex;
  flex-direction: column;
  gap: calc(var(--p-spacing) / 4);
  padding: calc(var(--p-spacing) / 2);
  background-color: var(--background-secondary);
  border-radius: var(--radius-s);
  max-height: calc(var(--size-4-18) * 2);
  overflow-y: auto;
}

.abele-datetime-picker__task-item {
  display: flex;
  gap: calc(var(--p-spacing) / 2);
  font-size: var(--font-small);
}

.abele-datetime-picker__task-time {
  color: var(--text-muted);
  white-space: nowrap;
}

.abele-datetime-picker__task-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;

  p,
  div {
    display: inline;
  }
}

.abele-datetime-picker__time {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: calc(var(--p-spacing) / 2);
}

.abele-datetime-picker__time-input-row {
  display: flex;
  align-items: center;
  gap: calc(var(--p-spacing) / 2);

  .abele-obsidian-input:not(.abele-datetime-picker__time-native) {
    flex: 1;
  }
}

.abele-datetime-picker__time-native {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  pointer-events: none;
}

.abele-datetime-picker__time-choices {
  display: flex;
  gap: calc(var(--p-spacing) / 4);
  flex-wrap: wrap;
}
</style>
