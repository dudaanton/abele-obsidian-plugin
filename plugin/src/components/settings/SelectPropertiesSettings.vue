<template>
  <!-- The properties picked from a list: one row each, its options' marks and how many, opened
       to edit in a window of its own. -->
  <Section
    class="abele-select-settings"
    :title="t('area.selectSettingsName')"
    :desc="t('area.selectSettingsDesc')"
  >
    <template #actions>
      <Icon icon="plus" :tooltip="t('area.selectAddPropertyTip')" @click="editing = ''" />
    </template>
    <EmptyState v-if="!list.length" :text="t('area.selectSettingsEmpty')" />
    <Setting
      v-for="property in list"
      :key="property.key"
      class="abele-select-settings__property"
      :name="property.key"
    >
      <template #desc>
        <span class="abele-select-settings__marks"
          ><SelectMark
            v-for="option in property.options.slice(0, 8)"
            :key="option.value"
            :option="option"
        /></span>
        <span class="abele-select-settings__summary">{{ summary(property) }}</span>
      </template>
      <Icon
        icon="pencil"
        :tooltip="t('area.selectEdit', { key: property.key })"
        @click="editing = property.key"
      />
      <Icon
        icon="x"
        :tooltip="t('area.selectRemoveProperty', { key: property.key })"
        @click="remove(property)"
      />
    </Setting>

    <SelectPropertyModal
      v-if="editing !== null"
      :property="edited ?? { key: '', multiple: false, options: [] }"
      :gone="!!editing && !edited"
      :taken="list.filter((p) => p !== edited).map((p) => p.key)"
      :uses="(value: string) => uses(editing ?? '', value)"
      :open-at="openAt"
      @save="save"
      @rename="rename"
      @close="editing = null"
    />
  </Section>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed, ref, watch } from 'vue'
import Setting from '../obsidian/Setting.vue'
import Section from '../obsidian/Section.vue'
import EmptyState from '../obsidian/EmptyState.vue'
import Icon from '../obsidian/Icon.vue'
import SelectMark from '../properties/SelectMark.vue'
import SelectPropertyModal from '../properties/SelectPropertyModal.vue'
import type { SelectOption, SelectProperty } from '@/properties/select'

/**
 * The settings' list of select properties. Saving is the caller's: it gets the whole list back
 * each time one property is added, changed or removed. Taking a property off the list changes
 * no note; its values are drawn as plain text again.
 */
const props = defineProps<{
  modelValue: SelectProperty[]
  /** How many notes hold `value` under `key`. */
  uses: (key: string, value: string) => number
  /** Opened on this property and option, for a stand that shows the window open. */
  initialEdit?: { property: number; option?: number }
}>()

const emit = defineEmits<{
  'update:modelValue': [list: SelectProperty[]]
  rename: [key: string, from: string, to: string]
}>()

const list = computed(() => props.modelValue)
/** The property open in its window, by its name — empty for a new one. Not by its place, which
    properties from another device may move. */
const initialKey = props.initialEdit && list.value[props.initialEdit.property]?.key
const editing = ref<string | null>(initialKey ?? null)
const edited = computed(() => list.value.find((p) => p.key === editing.value))
/** Each option of the open property as last on the list, with its place there. */
const seen = new Map<string, { option: SelectOption; at: number }>()
watch(editing, () => seen.clear(), { flush: 'sync' })
watch(
  edited,
  (property) => property?.options.forEach((option, at) => seen.set(option.value, { option, at })),
  { immediate: true, flush: 'sync' }
)
const openAt = computed(() =>
  initialKey !== undefined && editing.value === initialKey ? props.initialEdit?.option : undefined
)

const summary = (p: SelectProperty) =>
  t(p.multiple ? 'area.selectSummaryMany' : 'area.selectSummaryOne', { count: p.options.length })

const save = (property: SelectProperty) => {
  const next = edited.value
    ? list.value.map((p) => (p === edited.value ? property : p))
    : [...list.value, property]
  emit('update:modelValue', next)
}

/** The option's new name is saved as the notes take it, not when the window is done: closed
    without that, the notes would hold a name the list does not have. An option another device
    removed meanwhile comes back under that name, as it last was. */
const rename = (from: string, to: string) => {
  const property = edited.value
  if (property) {
    const taken = property.options.some((o) => o.value === to)
    const options = taken
      ? property.options.filter((o) => o.value !== from)
      : property.options.map((o) => (o.value === from ? { ...o, value: to } : o))
    if (!options.some((o) => o.value === to)) {
      const last = seen.get(from)
      options.splice(last?.at ?? options.length, 0, { ...last?.option, value: to })
    }
    emit(
      'update:modelValue',
      list.value.map((p) => (p === property ? { ...p, options } : p))
    )
  }
  emit('rename', editing.value ?? '', from, to)
}

const remove = (property: SelectProperty) =>
  emit(
    'update:modelValue',
    list.value.filter((p) => p !== property)
  )
</script>

<style>
.abele-select-settings__summary {
  display: inline-block;
  white-space: nowrap;
}

.abele-select-settings__marks {
  display: inline-flex;
  gap: var(--size-2-1);
  margin-inline-end: var(--size-4-2);
  vertical-align: middle;
}

.abele-select-settings__marks:empty {
  display: none;
}
</style>
