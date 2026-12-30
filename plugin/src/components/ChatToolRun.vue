<template>
  <TreeItem
    v-for="(row, index) in headers"
    :key="index === 0 ? id : row?.id"
    class="abele-chat-run-row"
    :class="[
      `abele-chat-run_${row ? callState(row) : state}`,
      {
        'abele-chat-run': index === 0,
        'abele-chat-run_preview': row,
        'abele-chat-run_command': row && isNodeCommandDisplay(row),
        'abele-chat-run_rename': kind === 'renameChat',
      },
    ]"
    :icon="row ? KIND_ICON[toolKind(row.toolName)] : icon"
    :text="row ? (isNodeCommandDisplay(row) ? t(hostRunLabel(row)) : callLabel(row)) : summary"
    collapsible
    :collapsed="!open"
    :data-message-id="index === 0 ? id : undefined"
    :data-run-ids="index === 0 ? runIds : undefined"
    @click="emit('update:open', !open)"
  >
    <template #end>
      <ChatToolPreview
        v-if="row"
        class="abele-chat-run__inline-file"
        :message="row"
        :resource-opener="resourceOpener"
      />
      <ChatRunControls v-if="row && isNodeCommandDisplay(row)" :message="row" />
      <span class="abele-chat-run__codes">
        <!-- The chat went more than one way from a call inside: opened, the switch is on it. -->
        <span v-if="forks && index === 0" :title="forkLabel" class="abele-chat-run__fork"
          ><Icon icon="git-branch" size="xs" :interactive="false" />{{ forks }}</span
        >
        <span
          class="abele-chat-run__dot"
          :class="rowState(row) !== 'done' && `abele-chat-run__dot_${rowState(row)}`"
          :title="STATE_LABEL[rowState(row)] || undefined"
          :role="rowState(row) !== 'done' ? 'img' : undefined"
          :aria-label="STATE_LABEL[rowState(row)] || undefined"
        />
      </span>
    </template>
    <template #below>
      <div v-if="row && lastOutput(row)" class="abele-chat-run__last-output">
        {{ lastOutput(row) }}
      </div>
    </template>
    <div v-if="open" class="abele-chat-run__calls">
      <slot />
    </div>
  </TreeItem>
  <!-- Saved results stay in the conversation when the work's details fold away. -->
  <slot v-if="!open" name="results" />
  <!-- A node call in the run was refused for want of access: its way through stays in sight
       with the run folded; opened, it is on the call's own line. -->
  <NodeAccessRefusal
    v-if="!open && refused"
    class="abele-chat-run__refusal"
    :refusal="refused"
    :given="nodeAccessGiven?.(refused)"
    @act="(r: NodeAccessRefusalData) => emit('node-access', r)"
  />
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { computed } from 'vue'
import TreeItem from './obsidian/TreeItem.vue'
import ChatToolPreview from './chat/ChatToolPreview.vue'
import ChatRunControls from './chat/ChatRunControls.vue'
import {
  hostRunLabel,
  hostRunOffline,
  nodeCommandOutput,
  isNodeCommandDisplay,
} from '@/ai/tools/node/hostRunControls'
import Icon from './obsidian/Icon.vue'
import NodeAccessRefusal from './chat/NodeAccessRefusal.vue'
import type { NodeAccessRefusal as NodeAccessRefusalData } from '@/ai/tools/node/accessRefusal'
import type { ChatMessage } from '@/ai/types'
import {
  callLabel,
  callState,
  foldedCalls,
  KIND_ICON,
  runKind,
  runState,
  runSummary,
  toolKind,
  type RunState,
} from '@/ai/toolRuns'

const props = defineProps<{
  id: string
  calls: ChatMessage[]
  open: boolean
  resourceOpener?: (path: string) => void
  /** Ways the chat went from a call inside the run, when it branched there. */
  forks?: number
  /** Whether the chat has since been given what a refused node call wanted. */
  nodeAccessGiven?: (refusal: NodeAccessRefusalData) => boolean
}>()
const emit = defineEmits<{
  (e: 'update:open', open: boolean): void
  (e: 'node-access', refusal: NodeAccessRefusalData): void
}>()
// Node transcript projections rebuild arrays while retaining unchanged call objects.
const stableCalls = computed<readonly ChatMessage[]>((previous) => {
  const calls = props.calls
  return previous?.length === calls.length && calls.every((call, index) => call === previous[index])
    ? previous
    : calls.slice()
})
const runIds = computed(() => stableCalls.value.map((call) => call.id).join(' '))
/** The last node call in the run refused for want of access. */
const refused = computed(
  () => stableCalls.value.findLast((c) => c.nodeAccessRefusal)?.nodeAccessRefusal
)

const STATE_LABEL: Record<RunState, string> = {
  running: t('streamB.theAgentIsWorkingOnIt.fd0a64'),
  waiting: t('streamB.waitingForYourApproval.af7a94'),
  failed: t('streamB.refusedOrFailed.18ffb0'),
  done: '',
}

const state = computed(() => runState(stableCalls.value))
const kind = computed(() => runKind(stableCalls.value))
const icon = computed(() =>
  state.value === 'running' && kind.value !== 'renameChat' ? 'loader' : KIND_ICON[kind.value]
)
const summary = computed(() => {
  const [row] = stableCalls.value
  return stableCalls.value.length === 1 && row && isNodeCommandDisplay(row)
    ? t(hostRunLabel(row))
    : runSummary(stableCalls.value)
})
const headers = computed(() => {
  if (props.open) return [null]
  const rows = foldedCalls(stableCalls.value)
  return stableCalls.value.length >= 4 ? [null, ...rows] : rows
})
const rowState = (row: ChatMessage | null) => (row ? callState(row) : state.value)
const lastOutput = (row: ChatMessage) =>
  hostRunOffline(row)
    ? t('streamB.codexNetworkOffline')
    : isNodeCommandDisplay(row)
      ? nodeCommandOutput(row)?.trimEnd().split('\n').at(-1)
      : undefined
const forkLabel = computed(() =>
  t('streamB.theChatWentWaysFromACall.6a5477', { v0: String(props.forks) })
)
</script>

<style lang="scss">
.abele-chat-run__last-output {
  margin-inline-start: var(--size-4-6);
  color: var(--text-muted);
  font-size: var(--font-ui-small);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
// A run sits in the chat as a quiet line, level with the messages' text. The line is as wide
// as its words unless file links need the row's room; their codes stay at the row's end.
// The counts are in the words already («Searched 3 · Read»).
.abele-chat-run-row > .tree-item-self {
  width: fit-content;
  max-width: 100%;
  color: var(--text-muted);
  font-size: var(--font-ui-small);

  .abele-tree-item__text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tree-item-flair-outer {
    margin-inline-start: var(--size-4-2);
  }
}
.abele-chat-run_running:not(.abele-chat-run_rename, .abele-chat-run_preview)
  > .tree-item-self
  .abele-tree-item__glyph
  svg {
  animation: abele-chat-run-spin 1.2s linear infinite;
}
// A failure summary says what went wrong, so it wraps instead of ending in an ellipsis.
.abele-chat-run_failed:not(.abele-chat-run_preview) > .tree-item-self {
  align-items: flex-start;

  .tree-item-inner {
    flex: 0 1 auto;
    min-width: 0;
  }

  .abele-tree-item__text {
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
.abele-chat-run_preview > .tree-item-self {
  width: 100%;

  .tree-item-inner {
    flex: none;
    max-width: none;
  }

  .abele-tree-item__text {
    flex: none;
    overflow: visible;
  }

  .abele-tree-item__glyph,
  .collapse-icon {
    flex-shrink: 0;
  }

  .tree-item-flair-outer,
  .abele-tree-item__end {
    min-width: 0;
    flex: 1 1 auto;
  }

  .abele-chat-run__codes {
    flex-shrink: 0;
    margin-inline-start: auto;
  }
}
.abele-chat-run_command > .tree-item-self .abele-tree-item__end {
  align-items: baseline;
}
.abele-ai-chat__messages > .abele-chat-run-row + .abele-chat-run-row:not(.abele-chat-run) {
  margin-top: 0;
}

body:not(.is-mobile, .is-phone) .abele-chat-run-row.is-collapsed > .tree-item-self {
  padding-block: 0;
  min-height: 1lh;
}

@keyframes abele-chat-run-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .abele-chat-run_running:not(.abele-chat-run_rename, .abele-chat-run_preview)
    > .tree-item-self
    .abele-tree-item__glyph
    svg {
    animation: none;
  }
}
.abele-chat-run__codes {
  display: inline-flex;
  align-items: center;
  gap: var(--size-4-2);
  color: var(--text-faint);
  font-size: var(--font-ui-smaller);
  font-variant-numeric: tabular-nums;
}
.abele-chat-run__fork {
  display: inline-flex;
  align-items: center;
  gap: var(--size-2-1);

  .abele-obsidian-icon {
    padding: 0;
  }
}
// The dot keeps its place in every run, empty when all is well, so runs line up.
.abele-chat-run__dot {
  width: var(--size-4-2);
  height: var(--size-4-2);
  border-radius: 50%;

  &_running {
    background-color: var(--interactive-accent);
  }
  &_waiting {
    background-color: var(--color-orange);
  }
  &_failed {
    background-color: var(--color-red);
  }
}
/* A call nests as a tree's child does: its glyph under the run's words, the same size as the
   run's glyph and as close to its own words. The guide's offset and the run's toggle are
   Obsidian's; what is added is the run's glyph and the gap after it. */
.abele-chat-run__calls {
  padding-block: var(--size-2-1);
  padding-inline-start: calc(var(--icon-xs) + var(--size-4-1) + var(--size-4-2));

  > .abele-chat-msg_tool-call {
    column-gap: var(--size-4-1);
  }

  .abele-chat-msg__icon .abele-obsidian-icon {
    padding: 0;
    --icon-size: var(--icon-xs);
  }
}

/* A finger's box stays as tall, but no wider than the glyph, or it would push the words away. */
body.is-mobile .abele-chat-run__calls button.abele-chat-msg__icon {
  min-width: 0;
}
</style>
