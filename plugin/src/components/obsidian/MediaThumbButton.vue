<template>
  <span
    v-if="previewable"
    class="abele-media-thumb-button"
    @click.stop
    @keydown.enter.stop
    @keydown.space.stop
  >
    <Button plain text="" :tooltip="label" :aria-label="label" @click="emit('open')"
      ><FileThumb :kind="kind" :src="src"
    /></Button>
  </span>
  <FileThumb v-else :kind="kind" :src="src" />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '@/i18n'
import Button from './Button.vue'
import FileThumb from './FileThumb.vue'

const props = defineProps<{
  kind: 'image' | 'video' | 'audio' | 'other'
  src?: string
  name: string
  disabled?: boolean
}>()
const emit = defineEmits<{ open: [] }>()
const previewable = computed(
  () => !props.disabled && (props.kind === 'image' || props.kind === 'video')
)
const label = computed(() => t('kit.previewImage', { name: props.name }))
</script>

<style lang="scss">
.abele-media-thumb-button {
  display: inline-flex;

  > .abele-obsidian-button {
    position: relative;
    height: var(--size-4-6);
    min-height: 0;
  }
}
body.is-phone .abele-media-thumb-button > .abele-obsidian-button {
  width: calc(var(--size-4-10) + var(--size-4-1));

  &::after {
    content: '';
    position: absolute;
    inset-inline: 0;
    inset-block: calc(-1 * (var(--size-4-2) + var(--size-2-1)));
  }
}
</style>
