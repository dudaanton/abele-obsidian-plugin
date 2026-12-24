<template>
  <Section
    :title="t('settings.TaskLabelsSettings.labels.934b8899')"
    :desc="t('settings.TaskLabelsSettings.labels_are_read_from_a.310aa3b6')"
    class="abele-task-labels"
  >
    <Setting
      class="abele-task-labels__property"
      :name="t('settings.TaskLabelsSettings.label_property.2b08cac9')"
      :desc="t('settings.TaskLabelsSettings.the_task_property_labels_are.5b8a2eb7')"
    >
      <Input
        :model-value="property"
        :placeholder="DEFAULT_LABEL_PROPERTY"
        @update:model-value="propertyChanged"
      />
    </Setting>
    <Setting
      class="abele-task-labels__priority-property"
      :name="t('settings.TaskLabelsSettings.priority_property.1588ceb0')"
      :desc="t('settings.TaskLabelsSettings.the_task_property_priority_is.19d87f4b')"
    >
      <Input
        :model-value="priorityProperty"
        :placeholder="t('settings.TaskLabelsSettings.priority.3092a5f0')"
        @update:model-value="priorityPropertyChanged"
      />
    </Setting>
    <!-- A label as a task row draws it, a dot of its colour and the word, its colour beside it. -->
    <Setting v-for="row in rows" :key="row.key" class="abele-task-labels__label">
      <template #name><LabelDot :text="row.label" :color="row.color" /></template>
      <Dropdown
        :options="colorOptions"
        :model-value="row.color"
        @update:model-value="(color: string) => colorChanged(row.label, color)"
      />
    </Setting>
    <Setting
      class="abele-task-labels__new"
      :name="t('settings.TaskLabelsSettings.add_a_label.43db67d6')"
      :desc="t('settings.TaskLabelsSettings.to_colour_a_label_before.7f8888f5')"
    >
      <Input v-model="newLabel" :placeholder="t('settings.TaskLabelsSettings.label.0e66373f')" />
      <Button
        :text="t('settings.TaskLabelsSettings.add.9fd728c6')"
        :tooltip="t('settings.TaskLabelsSettings.add_this_label_to_the.b2c3c5b9')"
        @click="addLabel"
      />
    </Setting>
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, unref } from 'vue'
import { debounceSave } from '@/helpers/beforeHidden'
import Section from '../obsidian/Section.vue'
import Setting from '../obsidian/Setting.vue'
import Input from '../obsidian/Input.vue'
import Dropdown from '../obsidian/Dropdown.vue'
import Button from '../obsidian/Button.vue'
import LabelDot from '../obsidian/LabelDot.vue'
import { AbeleConfig } from '@/services/AbeleConfig'
import { GlobalStore } from '@/stores/GlobalStore'
import { KIT_COLORS, KIT_COLOR_NAMES, isKitColor } from '@/constants/colors'
import { DEFAULT_LABEL_PROPERTY, labelColor, labelKey } from '@/helpers/taskMeta'

const config = AbeleConfig.getInstance()

const property = ref(config.taskLabelProperty)
const priorityProperty = ref(config.taskPriorityProperty)
const priorityPropertyChanged = (value: string) => {
  priorityProperty.value = value
  config.taskPriorityProperty = value.trim() || 'priority'
  save()
}
/** Typed in on this screen and not yet on any task or given a colour. */
const added = ref<string[]>([])
const newLabel = ref('')
/** The save is debounced; this redraws the preview at once rather than half a second later. */
const changed = ref(0)

const colorOptions = KIT_COLORS.map((color) => ({ value: color, display: KIT_COLOR_NAMES[color] }))

const save = debounceSave(() => config.saveSettings(), 500)

/**
 * Every label worth offering a colour for: those tasks carry now — read from the task list
 * already in memory, not from the vault — those that already have a colour, and those typed
 * in here. One row per label whatever its case, spelled as first met.
 */
const rows = computed(() => {
  void config.version.value
  void changed.value
  const byKey = new Map<string, string>()
  const offer = (label: string) => {
    const key = labelKey(label)
    if (key && !byKey.has(key)) byKey.set(key, label.trim())
  }

  for (const entry of config.taskLabelColors) offer(entry.value)
  const tasks = unref(GlobalStore.getInstance().tasksList)?.tasks
  for (const task of tasks?.values() ?? []) task.labels.forEach(offer)
  added.value.forEach(offer)

  return [...byKey.entries()]
    .map(([key, label]) => ({ key, label, color: labelColor(label, config.taskLabelColors) }))
    .sort((a, b) => a.label.localeCompare(b.label))
})

const propertyChanged = (value: string) => {
  property.value = value
  config.taskLabelProperty = value.trim() || DEFAULT_LABEL_PROPERTY
  save()
}

const colorChanged = (label: string, color: string) => {
  const key = labelKey(label)
  const rest = config.taskLabelColors.filter((entry) => labelKey(entry.value) !== key)
  // Grey is no colour at all, so choosing it drops the entry rather than storing it.
  config.taskLabelColors =
    isKitColor(color) && color !== 'grey' ? [...rest, { value: label, color }] : rest
  changed.value++
  save()
}

const addLabel = () => {
  const label = newLabel.value.replace(/^#+/, '').trim()
  if (!label) return
  added.value = [...added.value, label]
  newLabel.value = ''
}
</script>
