<template>
  <!-- A line the session draws across the conversation, like a date divider: it compacted here
       (how much it held before and after; what it kept is in the tooltip, the retelling opens on
       a press), it is compacting now, or something it left running woke it. -->
  <div
    v-if="said"
    class="abele-session-mark"
    :class="[
      `abele-session-mark_${mark.kind}`,
      mark.level && `abele-session-mark_${mark.level}`,
      { 'abele-session-mark_file-wake': mark.fileWake },
    ]"
    :role="mark.kind === 'failed' || mark.level === 'error' ? 'alert' : 'note'"
  >
    <div class="abele-session-mark__line" />
    <span
      ref="label"
      class="abele-session-mark__label"
      :role="expandable ? 'button' : undefined"
      :tabindex="expandable ? 0 : undefined"
      :aria-expanded="expandable ? open : undefined"
      @click="expandable && (open = !open)"
      @keydown.enter.prevent="expandable && (open = !open)"
    >
      <Icon
        v-if="incoming"
        :icon="open ? 'chevron-down' : 'chevron-right'"
        size="xs"
        :interactive="false"
      />
      <Icon :icon="glyph" size="xs" :interactive="false" />
      <NodeErrorText v-if="mark.kind === 'failed' || mark.level === 'error'" :error="said" />
      <span v-else class="abele-session-mark__text">{{ said }}</span>
    </span>
    <div class="abele-session-mark__line" />
  </div>
  <div v-if="open && expandable" class="abele-session-mark__summary">
    <ul v-if="mark.fileWake">
      <li v-for="(path, index) in filePaths" :key="index">{{ path }}</li>
    </ul>
    <ol v-else-if="items.length" class="abele-session-mark__items">
      <li v-for="(item, index) in items" :key="index">
        <span>{{
          revealed.has(index) || item.length <= preview ? item : item.slice(0, preview) + '…'
        }}</span>
        <Button
          v-if="item.length > preview && !revealed.has(index)"
          quiet
          :text="t('chat.listenerShowMore')"
          @click="revealed.add(index)"
        />
      </li>
    </ol>
    <ol v-else-if="mark.taskWake">
      <li v-for="sequence in mark.taskWake.sequences" :key="sequence">{{ sequence }}</li>
    </ol>
    <Markdown v-else-if="summary" :text="summary" />
  </div>
</template>

<script setup lang="ts">
import NodeErrorText from '@/components/NodeErrorText.vue'
import { t } from '@/i18n'
import type { FileChange } from '@/automations/FileTriggers'
import { presentUiField } from '@/i18n/streamBErrors'
import { computed, ref, watchEffect } from 'vue'
import { setTooltip } from 'obsidian'
import Button from '../obsidian/Button.vue'
import Icon from '../obsidian/Icon.vue'
import Markdown from '../obsidian/Markdown.vue'
import { tokens, type SessionMark } from './types'

const props = defineProps<{ mark: SessionMark; summary?: string; incoming?: string }>()
const open = ref(false)
const preview = 1000
const revealed = ref(new Set<number>())
// Listener turns store their JSON array on the line after the policy header.
// Decode only when expanded. Older or damaged records retain the sequence list.
const items = computed<string[]>(() => {
  if (!props.incoming) return []
  try {
    const rows = JSON.parse(props.incoming.slice(props.incoming.indexOf('\n') + 1))
    if (!Array.isArray(rows)) return []
    return rows.map(
      ({ id, data }) =>
        id + ' · ' + (typeof data === 'string' ? data : JSON.stringify(data, null, 2))
    )
  } catch {
    return []
  }
})
const expandable = computed(() =>
  Boolean(
    props.incoming ||
      props.summary ||
      props.mark.fileWake?.changes.length ||
      props.mark.taskWake?.sequences.length
  )
)

const KIND_LABEL = {
  created: 'chat.fileWakeCreated',
  deleted: 'chat.fileWakeDeleted',
  renamed: 'chat.fileWakeRenamed',
} as const
function describeChange(kind: FileChange['kind'], name: string): string {
  return kind === 'modified' ? name : t(KIND_LABEL[kind], { name })
}
const filePaths = computed(() =>
  (props.mark.fileWake?.changes ?? []).map(({ kind, path, oldPath }) =>
    describeChange(kind, oldPath ? `${oldPath} → ${path}` : path)
  )
)
const fileLabel = computed(() => {
  const wake = props.mark.fileWake
  const first = wake?.changes[0]
  if (!wake || !first) return undefined
  const name = describeChange(first.kind, first.path.slice(first.path.lastIndexOf('/') + 1))
  const count =
    wake.changes.length -
    1 +
    Object.values(wake.additional ?? {}).reduce((total, value) => total + (value ?? 0), 0)
  return count ? t('chat.fileWakeMore', { name, count }) : name
})

const ICON = {
  compacting: 'loader',
  compacted: 'fold-vertical',
  woke: 'alarm-clock',
  failed: 'triangle-alert',
  notice: 'info',
} as const
/** A notice says how much it matters by its glyph and colour. */
const LEVEL_ICON = { info: 'info', warning: 'triangle-alert', error: 'circle-alert' } as const
const glyph = computed(() =>
  props.mark.kind === 'notice' ? LEVEL_ICON[props.mark.level ?? 'info'] : ICON[props.mark.kind]
)
const said = computed(() => {
  const { mark } = props
  if (mark.kind === 'notice') return fileLabel.value ?? presentUiField(mark, 'text')
  if (mark.kind === 'compacting') return t('chat.compacting')
  if (mark.kind === 'woke')
    return t('chat.woke', {
      text: mark.text == null ? t('chat.backgroundEnded') : presentUiField(mark, 'text'),
    })
  if (mark.kind === 'failed')
    return t('chat.compactFailed', { reason: mark.text ? `: ${presentUiField(mark, 'text')}` : '' })
  return mark.before && mark.after
    ? t('chat.compactedCounts', { before: tokens(mark.before), after: tokens(mark.after) })
    : t('chat.compacted')
})
const label = ref<HTMLElement>()
watchEffect(() => {
  const tip = [
    ...filePaths.value,
    props.mark.detail,
    props.mark.focus && t('chat.keptFocus', { focus: props.mark.focus }),
    props.summary && (open.value ? t('chat.hideSummary') : t('chat.showSummary')),
  ]
    .filter(Boolean)
    .join('\n')
  if (label.value) setTooltip(label.value, tip)
})
</script>

<style lang="scss">
.abele-session-mark {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  margin: var(--size-4-3) 0;
  color: var(--text-muted);
  font-size: var(--font-ui-smaller);
}
.abele-session-mark__line {
  flex: 1 1 auto;
  border-top: var(--border-width) solid var(--background-modifier-border);
}
.abele-session-mark__label {
  display: inline-flex;
  align-items: center;
  gap: var(--size-4-1);
  overflow-wrap: anywhere;

  .abele-obsidian-icon {
    padding: 0;
  }
  &[role='button'] {
    cursor: var(--cursor);

    &:hover {
      color: var(--text-normal);
    }
  }
}
.abele-session-mark_file-wake .abele-session-mark__label {
  min-width: 0;
  max-width: 100%;

  .abele-obsidian-icon {
    flex-shrink: 0;
  }
}
.abele-session-mark_file-wake .abele-session-mark__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.abele-session-mark__items li > span {
  white-space: pre-wrap;
}
.abele-session-mark__summary li {
  overflow-wrap: anywhere;
}
.abele-session-mark_failed .abele-session-mark__label,
.abele-session-mark_error .abele-session-mark__label {
  color: var(--text-error);
}
.abele-session-mark_warning .abele-session-mark__label {
  color: var(--text-warning);
}
.abele-session-mark_compacting .abele-obsidian-icon__icon {
  animation: abele-session-mark-spin 1.2s linear infinite;
}
.abele-session-mark__summary {
  margin: 0 0 var(--size-4-3);
  color: var(--text-muted);
  font-size: var(--font-ui-small);
}
@keyframes abele-session-mark-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
