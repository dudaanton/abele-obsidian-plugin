<template>
  <div v-if="unfinished && !running" class="abele-picture-work-busy" role="status">
    {{ t('screens.shrink.unfinishedWrite') }}
  </div>
  <div v-else-if="running && !unfinishedOnly" class="abele-picture-work-busy">
    <span>{{ t('screens.shrink.inProgress') }}</span>
    <Button quiet :text="t('screens.shrink.title')" @click="open" />
  </div>
</template>

<script setup lang="ts">
import type { Vault } from 'obsidian'
import { computed } from 'vue'
import { t } from '@/i18n'
import { openUtilityDialog } from '@/commands/utilityDialogs'
import { pictureRun } from '@/media/pictureRun'
import { unfinishedPictureWrite } from '@/media/shrinkWork'
import Button from './obsidian/Button.vue'

const props = defineProps<{ vault: Vault; unfinishedOnly?: boolean }>()
const running = computed(() => pictureRun(props.vault).state.phase === 'running')
const unfinished = computed(() => unfinishedPictureWrite(props.vault))
const open = () => void openUtilityDialog('shrinkPictures')
</script>

<style lang="scss">
.abele-picture-work-busy {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-4-2);
  color: var(--text-muted);
}
</style>
