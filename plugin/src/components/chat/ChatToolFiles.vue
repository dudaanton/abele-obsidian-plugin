<template>
  <span
    v-if="paths.length"
    class="abele-chat-tool-files"
    :class="{
      'abele-chat-tool-files_inline': inline,
      'abele-chat-tool-files_exact': exactLabels,
    }"
  >
    <template v-for="(path, index) in visiblePaths" :key="index">
      <span v-if="arrow && index === 1" class="abele-chat-tool-files__arrow">→</span>
      <span
        class="abele-chat-msg__tool-summary abele-chat-msg__tool-link"
        role="link"
        tabindex="0"
        :aria-disabled="cannotOpen(path) || undefined"
        :title="displayPath(path)"
        @click.stop="open(path, $event)"
        @auxclick.middle.stop.prevent="open(path, $event)"
        @keydown.enter.stop="open(path)"
        >{{
          compact
            ? displayPath(path).split(/[/\\]/).pop()?.replace(/\.md$/i, '')
            : displayPath(path)
        }}</span
      >
    </template>
    <span v-if="hiddenCount" class="abele-chat-tool-files__more">+{{ hiddenCount }}</span>
  </span>
</template>
<script setup lang="ts">
import { computed, inject } from 'vue'
import type { ChatMessage } from '@/ai/types'
import { webAddress } from '@/ai/toolWebPage'
import { openExternal } from '@/helpers/openExternal'
import { toolFilePaths } from '@/ai/toolFiles'
import { openVaultFile } from '@/ai/openChat'
import { Keymap, Notice } from 'obsidian'
import { t } from '@/i18n'
import { NODE_CODE_LINK_OPENER } from '@/node/codeLinkContext'
import { isNodeCodeLink } from '@/node/codeLinks'
import { resolveHostCodeLink } from '@/node/hostCodeLink'
const props = defineProps<{
  message: ChatMessage
  paths?: string[]
  compact?: boolean
  exactLabels?: boolean
  inline?: boolean
  arrow?: boolean
  resourceOpener?: (path: string) => void
}>()
const paths = computed(() => props.paths ?? toolFilePaths(props.message))
const visiblePaths = computed(() =>
  props.inline && props.compact ? paths.value.slice(0, 3) : paths.value
)
const hiddenCount = computed(() => paths.value.length - visiblePaths.value.length)
const codeOpener = inject(NODE_CODE_LINK_OPENER, undefined)
const displayPath = (path: string) =>
  props.exactLabels ? path : (resolveHostCodeLink(path)?.path ?? path)
const unavailable = computed(
  () =>
    !props.resourceOpener &&
    !props.message.toolNodeTarget &&
    props.message.toolName?.startsWith('node_')
)
function cannotOpen(path: string) {
  if (webAddress(path)) return false
  if (resolveHostCodeLink(path)) return !codeOpener?.canOpen?.(path)
  return unavailable.value || !!props.message.toolName?.startsWith('host_')
}
function open(path: string, event?: MouseEvent) {
  const address = webAddress(path)
  if (address) {
    openExternal(address.href, '_blank', 'noopener')
    return
  }
  if (isNodeCodeLink(path) && resolveHostCodeLink(path)) {
    if (codeOpener?.canOpen?.(path)) codeOpener(path)
    else new Notice(t('streamB.nodeUnavailable.14c28f'))
    return
  }
  if (props.message.toolName?.startsWith('host_')) {
    new Notice(t('streamB.nodeUnavailable.14c28f'))
    return
  }
  if (props.resourceOpener) props.resourceOpener(path)
  else if (unavailable.value) new Notice(t('streamB.nodeUnavailable.14c28f'))
  else if (props.message.toolNodeTarget) {
    const target = props.message.toolNodeTarget
    void import('@/node/openToolFile')
      .then(({ openNodeToolFile }) => openNodeToolFile(path, target))
      .catch(() => new Notice(t('streamB.nodeUnavailable.14c28f')))
  } else if (event && (event.button === 1 || event.metaKey || event.ctrlKey)) {
    const pane = Keymap.isModEvent(event)
    void openVaultFile(path, event.button === 1 || pane === true ? 'tab' : pane)
  } else void openVaultFile(path)
}
</script>
<style lang="scss">
.abele-chat-tool-files {
  display: inline-flex;
  flex-wrap: wrap;
  gap: var(--size-2-1) var(--size-4-2);
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;

  > .abele-chat-msg__tool-link {
    min-width: 0;
    max-width: 100%;
    white-space: normal;
    overflow: visible;
  }
}
.abele-chat-tool-files__more {
  flex: none;
  color: var(--text-muted);
}
.abele-chat-tool-files_exact > .abele-chat-msg__tool-link {
  white-space: pre-wrap;
}
.abele-chat-tool-files_inline {
  flex: 1 1 auto;
  flex-wrap: nowrap;

  > .abele-chat-msg__tool-link {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
}
</style>
