<template>
  <div class="abele-criterion">
    <div class="abele-criterion__inputs-wrapper">
      <ObsidianDropdown v-model="criterion.type" :options="typeOptions" />
      <ObisidianInput
        v-if="criterion.type === 'property'"
        v-model="criterion.property"
        class="abele-criterion__input"
        :placeholder="t('screens.replace.propertyName')"
      />
      <ObsidianDropdown v-model="criterion.operator" :options="options" />
      <ObisidianInput
        v-if="criterion.operator !== 'exists' && criterion.operator !== 'notExists'"
        v-model="criterion.value"
        class="abele-criterion__input abele-criterion__input_stretch"
        :placeholder="t('screens.replace.value')"
      />
    </div>
    <ObsidianIcon
      icon="x"
      :tooltip="t('screens.replace.removeCondition')"
      @click="emit('remove')"
    />
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { Criterion } from '@/entities/Criterion'
import ObsidianDropdown from './obsidian/Dropdown.vue'
import ObisidianInput from './obsidian/Input.vue'
import ObsidianIcon from './obsidian/Icon.vue'
import { computed } from 'vue'

const props = defineProps<{
  criterion: Criterion
}>()

const options = computed(() => {
  switch (props.criterion.type) {
    case 'path':
    case 'name':
    case 'content':
      return [
        { value: 'equals', display: t('screens.replace.equals') },
        { value: 'contains', display: t('screens.replace.contains') },
        { value: 'notContains', display: t('screens.replace.notContains') },
        { value: 'startsWith', display: t('screens.replace.startsWith') },
        { value: 'endsWith', display: t('screens.replace.endsWith') },
        { value: 'regex', display: t('screens.replace.regex') },
      ]
    case 'property':
      return [
        { value: 'equals', display: t('screens.replace.equals') },
        { value: 'contains', display: t('screens.replace.contains') },
        { value: 'notContains', display: t('screens.replace.notContains') },
        { value: 'startsWith', display: t('screens.replace.startsWith') },
        { value: 'endsWith', display: t('screens.replace.endsWith') },
        { value: 'regex', display: t('screens.replace.regex') },
        { value: 'exists', display: t('screens.replace.exists') },
        { value: 'notExists', display: t('screens.replace.notExists') },
      ]
    default:
      return []
  }
})

const typeOptions = [
  { value: 'path', display: t('screens.replace.path') },
  { value: 'name', display: t('screens.replace.name') },
  { value: 'property', display: t('screens.replace.property') },
  { value: 'content', display: t('screens.replace.content') },
]

const emit = defineEmits<{
  (e: 'remove'): void
}>()
</script>

<style lang="scss">
.abele-criterion {
  display: flex;
  align-items: center;
  gap: calc(var(--p-spacing) / 4);

  .abele-obsidian-icon {
    align-self: flex-start;
    min-height: var(--input-height);
  }
}

.abele-criterion__inputs-wrapper {
  display: flex;
  align-items: center;
  width: 100%;
  gap: calc(var(--p-spacing) / 4);
}

@media (max-width: 845px) {
  .abele-criterion__inputs-wrapper {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: calc(var(--p-spacing) / 4);

    .abele-obsidian-icon {
      grid-column: 1 / -1;
    }
  }
}

@media (max-width: 460px) {
  .abele-criterion__inputs-wrapper {
    grid-template-columns: 1fr;
    gap: calc(var(--p-spacing) / 4);
  }
}

.abele-criterion__input {
  flex: 1;
}

.abele-criterion__input_stretch {
  @media (max-width: 845px) {
    grid-column: 1 / -1;
  }
}
</style>
