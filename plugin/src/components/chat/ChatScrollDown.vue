<template>
  <div class="abele-chat-scroll-down">
    <Icon
      icon="arrow-down"
      interactive
      data-keeps-focus
      :tooltip="t('chat.jumpToLatest')"
      @mousedown.prevent
      @click="emit('jump')"
    />
  </div>
</template>

<script setup lang="ts">
import Icon from '@/components/obsidian/Icon.vue'
import { t } from '@/i18n'

const emit = defineEmits<{ jump: [] }>()
</script>

<style lang="scss">
.abele-chat-scroll-down {
  position: relative;
  flex: 0 0 0;
  min-block-size: 0;
  pointer-events: none;

  > .clickable-icon {
    position: absolute;
    inset-inline-end: var(--size-4-4);
    inset-block-end: var(--size-4-2);
    z-index: 1;
    pointer-events: auto;
    aspect-ratio: 1;
    border-radius: var(--radius-xl);
    background: var(--background-primary);
    box-shadow: var(--shadow-s);

    &:hover {
      background-image: linear-gradient(
        var(--background-modifier-hover),
        var(--background-modifier-hover)
      );
    }
  }
}

.abele-chat-selection_placed ~ .abele-chat-scroll-down {
  display: none;
}
</style>
