<template>
  <div class="abele-chat-scroll-down">
    <Icon
      icon="arrow-down"
      interactive
      no-hover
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
    cursor: var(--cursor-link);
    aspect-ratio: 1;
    border-radius: var(--radius-xl);
    border: var(--border-width) solid var(--background-modifier-border);
    background: var(--interactive-normal);
    box-shadow: var(--input-shadow);

    @media (hover: hover) {
      &:hover {
        color: var(--icon-color-hover);
        background-color: var(--interactive-normal);
        background-image: linear-gradient(
          var(--background-modifier-hover),
          var(--background-modifier-hover)
        );
      }
    }
  }
}

body:is(.is-phone, .is-mobile) .abele-chat-scroll-down > .abele-obsidian-icon.clickable-icon {
  box-sizing: border-box;
  min-inline-size: var(--abele-touch-min, 44px);
  min-block-size: var(--abele-touch-min, 44px);
  border-radius: 50%;
}

.abele-chat-selection_placed ~ .abele-chat-scroll-down {
  display: none;
}
</style>
