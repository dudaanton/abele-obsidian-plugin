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
  --abele-chat-jump-size: var(--size-4-8);
  position: relative;
  flex: 0 0 0;
  min-block-size: 0;
  pointer-events: none;

  > .abele-obsidian-icon.clickable-icon {
    position: absolute;
    inset-inline-end: var(--size-4-4);
    inset-block-end: var(--size-4-2);
    z-index: 1;
    pointer-events: auto;
    cursor: var(--cursor-link);
    box-sizing: border-box;
    inline-size: var(--abele-chat-jump-size);
    block-size: var(--abele-chat-jump-size);
    padding: 0;
    flex-shrink: 0;
    border-radius: 50%;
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

body:is(.is-phone, .is-mobile) .abele-chat-scroll-down {
  --abele-chat-jump-size: var(--abele-touch-min, 44px);
}

.abele-chat-selection_placed ~ .abele-chat-scroll-down {
  display: none;
}
</style>
