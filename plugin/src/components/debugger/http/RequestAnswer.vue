<template>
  <!-- The answer, as DevTools reads a request: a line of facts, then the body and the headers. -->
  <div ref="answer" class="abele-http-request__answer" aria-live="polite">
    <template v-if="outcome?.kind === 'answered'">
      <div class="abele-http-request__facts abele-selectable">
        <span
          class="abele-http-request__status"
          :class="`abele-http-request__status_${statusTone(outcome.response.status)}`"
          >{{ outcome.response.status }}</span
        >
        <span>{{ outcome.response.reason }}</span>
        <span class="abele-http-request__fact">{{ outcome.response.ms }} ms</span>
        <span class="abele-http-request__fact">{{ bytes(outcome.response.bytes) }}</span>
        <span v-if="shownAt" class="abele-http-request__fact">{{ shownAt }}</span>
        <a
          v-if="recorded || outcome.response.steps"
          class="abele-http-request__steps"
          role="button"
          tabindex="0"
          @click="emit('open-run')"
          @keydown.enter="emit('open-run')"
          ><Icon icon="list-video" size="xs" no-hover />{{
            outcome.response.steps
              ? stepsInCode(outcome.response.steps)
              : t('debug.httpOpenRecorded')
          }}</a
        >
      </div>
      <Tabs v-model="answerTab" level="secondary" :tabs="answerTabs" />
      <div v-if="answerTab === 'body' && compareWith" class="abele-http-request__compare">
        <div class="abele-http-request__compare-head">
          <span>{{ t('streamC.06dfcaf5fb7a968a') }} {{ compareWith.at }}</span>
          <Icon
            icon="x"
            size="xs"
            :tooltip="t('streamC.3c42477022526f1c')"
            @click="emit('compare', undefined)"
          />
        </div>
        <Diff
          :text-left="compareWith.body ?? ''"
          :text-right="outcome.response.body"
          layout="unified"
          :label-before="compareWith.at"
          :label-after="t('streamC.0c2beefde8fa8421')"
          :empty-text="t('streamC.ea655da9d8ae8bd3')"
        />
      </div>
      <EmptyState
        v-else-if="answerTab === 'body' && !outcome.response.body"
        :text="t('streamC.c8c2e1d98310b574')"
      />
      <DebugValueView
        v-else-if="answerTab === 'body'"
        class="abele-http-request__body-view"
        :name="t('streamC.6ccaa6415b5ee449')"
        :value="outcome.response.body"
        wrap
      />
      <!-- Name and value in two columns, as DevTools lists them: a long value (a policy, a
           cookie) wraps under itself and never pushes its name out. -->
      <dl v-else-if="answerTab === 'headers'" class="abele-http-request__headers abele-selectable">
        <template v-for="(h, i) in outcome.response.headers" :key="i">
          <dt>{{ h.key }}</dt>
          <dd>
            <code class="abele-http-request__header-value">{{ h.value }}</code>
          </dd>
        </template>
      </dl>
      <div
        v-else-if="answerTab === 'history'"
        class="abele-http-request__rows abele-http-request__history abele-selectable"
      >
        <TreeItem
          v-for="h in history"
          :key="h.id"
          flush
          :text="h.at"
          :note="h.environment"
          :active="h.id === (shownSend ?? history[0]?.id)"
          @click="emit('show-send', h.id)"
        >
          <template #end>
            <Icon
              v-if="h.intoRun"
              icon="circle-dot"
              size="xs"
              no-hover
              class="abele-http-request__in-run"
              :tooltip="t('streamC.09d892425ee70442')"
            />
            <span class="abele-http-request__fact">{{
              h.ms !== undefined ? `${h.ms} ms` : ''
            }}</span>
            <span
              class="abele-http-request__status"
              :class="`abele-http-request__status_${h.failed ? 'error' : statusTone(h.status ?? 0)}`"
              >{{ h.failed ? '—' : h.status }}</span
            >
          </template>
          <template #actions>
            <Icon
              icon="git-compare"
              size="xs"
              :tooltip="t('streamC.bb676eb6678e12ad')"
              :disabled="h.failed || h.id === (shownSend ?? history[0]?.id)"
              @click.stop="emit('compare', h.id)"
            />
          </template>
        </TreeItem>
      </div>
      <div v-else class="abele-http-request__rows">
        <TreeItem
          v-for="(c, i) in outcome.response.checks ?? []"
          :key="i"
          flush
          plain
          :text="c.text"
        >
          <template #end>
            <ResultMark
              :state="c.passed ? 'done' : 'error'"
              :text="c.passed ? t('streamC.85cd61f8c3c8a01e') : t('kit.failed')"
            />
          </template>
        </TreeItem>
      </div>
    </template>
    <div
      v-else-if="outcome?.kind === 'failed'"
      class="abele-http-request__notice abele-http-request__notice_error"
      role="status"
    >
      <Icon icon="circle-x" size="xs" no-hover />
      <NodeErrorText :error="outcome.reason" />
    </div>
    <div
      v-else-if="outcome?.kind === 'unknown'"
      class="abele-http-request__notice abele-http-request__notice_warning"
      role="status"
    >
      <Icon icon="circle-help" size="xs" no-hover />
      <NodeErrorText v-if="outcome.reason" :error="outcome.reason" />
      <span v-else>{{ t('streamC.c43b098892a1b5a1', { v1: String(outcome.after) }) }}</span>
    </div>
    <div v-else-if="outcome?.kind === 'sending'" class="abele-http-request__notice" role="status">
      <StatusDot tone="accent" :label="t('streamC.e595f17fac1d8384')" pulse />
      <span>{{ t('streamC.343517de2f012b5c') }}</span>
    </div>
    <!-- Nothing sent and it cannot go as it is: why, where the answer would be, with the way
         to put it right when that is a key this device lacks. -->
    <div
      v-else-if="blocked"
      class="abele-http-request__notice abele-http-request__notice_error"
      role="status"
    >
      <Icon :icon="unsent ? 'corner-down-right' : 'key-round'" size="xs" no-hover />
      <span class="abele-http-request__why">{{ blocked }}</span>
      <Button
        v-if="missingKey"
        class="abele-http-request__open-keys"
        :text="t('streamC.20ddc5d1000b3b31')"
        @click="emit('open-keys')"
      />
      <Button
        v-else-if="unsent"
        class="abele-http-request__open-keys"
        :text="t('requests.capture.sendFirst', { name: unsent.from.name })"
        @click="emit('send-first', unsent.from.id)"
      />
    </div>
    <EmptyState v-else :text="t('streamC.21e20af8ac700aae')" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Platform } from 'obsidian'
import { viewWindow } from '@/helpers/viewDocument'
import { t } from '@/i18n'
import NodeErrorText from '@/components/NodeErrorText.vue'
import Button from '../../obsidian/Button.vue'
import EmptyState from '../../obsidian/EmptyState.vue'
import Icon from '../../obsidian/Icon.vue'
import ResultMark from '../../obsidian/ResultMark.vue'
import StatusDot from '../../obsidian/StatusDot.vue'
import Tabs from '../../obsidian/Tabs.vue'
import TreeItem from '../../obsidian/TreeItem.vue'
import Diff from '../../Diff.vue'
import DebugValueView from '../DebugValueView.vue'
import { bytes } from '../trace/format'
import type { HttpCapture, HttpOutcome, HttpSend } from './types'

const props = defineProps<{
  recorded?: boolean
  outcome?: HttpOutcome
  /** Every sending of it, the latest first. */
  history: HttpSend[]
  /** The sending whose answer is shown, when not the latest. */
  shownSend?: string
  /** An earlier sending the answer shown is compared with. */
  compareWith?: HttpSend
  /** Why it cannot go as it is, said where the answer would be. */
  blocked?: string
  /** A key this device does not have is what keeps it from going. */
  missingKey?: boolean
  /** An earlier answer it takes a value from, when that request was not sent yet. */
  unsent?: HttpCapture
}>()
const emit = defineEmits<{
  (e: 'open-run'): void
  (e: 'show-send', id: string): void
  (e: 'compare', id: string | undefined): void
  (e: 'open-keys'): void
  (e: 'send-first', id: string): void
}>()

const phone = Platform.isPhone
const answer = ref<HTMLElement>()
/** When the answer shown was sent, if it is not the latest. */
const shownAt = computed(() =>
  props.shownSend && props.shownSend !== props.history[0]?.id
    ? props.history.find((h) => h.id === props.shownSend)?.at
    : undefined
)
/** `1 step in code`, `3 steps in code`. */
const stepsInCode = (n: number) =>
  t('streamC.56dbc16aaad1e94c', { v1: String(n), v2: String(n === 1 ? 'step' : 'steps') })

const answerTab = ref('body')
watch(
  () => props.outcome,
  (now, before) => {
    // A fresh answer is read from its body; looking through the history keeps its tab.
    if (now?.kind !== 'answered' || before?.kind !== 'answered') answerTab.value = 'body'
    if (phone && before?.kind === 'sending' && now?.kind !== 'sending')
      void nextTick(() =>
        viewWindow(answer.value).requestAnimationFrame(() =>
          answer.value?.scrollIntoView?.({ block: 'start', behavior: 'auto' })
        )
      )
  }
)
watch(
  () => props.compareWith,
  (c) => c && (answerTab.value = 'body')
)
const answerTabs = computed(() => {
  const r = props.outcome?.kind === 'answered' ? props.outcome.response : undefined
  const checks = r?.checks ?? []
  return [
    { id: 'body', label: t('streamC.6ccaa6415b5ee449') },
    {
      id: 'headers',
      label: t('settings.ai.McpServerModal.headers.194e9fe6'),
      badge: r?.headers.length,
    },
    ...(checks.length
      ? [
          {
            id: 'checks',
            label: t('settings.ai.InterceptorSettings.checks.de07d072'),
            badge: `${checks.filter((c) => c.passed).length}/${checks.length}`,
          },
        ]
      : []),
    ...(props.history.length > 1
      ? [{ id: 'history', label: t('streamC.0e76960093379060'), badge: props.history.length }]
      : []),
  ]
})
const statusTone = (status: number) => (status >= 400 ? 'error' : status >= 300 ? 'muted' : 'ok')
</script>

<style lang="scss">
// The tab already says it is the body; the viewer keeps only its size and lines.
.abele-http-request__body-view .abele-debug-value-view__name {
  display: none;
}

.abele-http-request__answer {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
  padding-top: var(--size-4-3);
  border-top: var(--border-width) solid var(--background-modifier-border);
}

.abele-http-request__facts {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--size-2-2) var(--size-4-2);
  font-size: var(--font-ui-small);
  color: var(--text-normal);
}

.abele-http-request__status {
  font-family: var(--font-monospace);
  font-weight: var(--font-semibold);
}
.abele-http-request__status_ok {
  color: var(--color-green);
}
.abele-http-request__status_error {
  color: var(--text-error);
}
.abele-http-request__status_muted {
  color: var(--text-muted);
}

.abele-http-request__fact {
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.abele-http-request__steps {
  display: inline-flex;
  align-items: center;
  gap: var(--size-2-2);
  margin-inline-start: auto;
  color: var(--text-accent);
  cursor: var(--cursor);

  .abele-obsidian-icon {
    height: auto;
    padding: 0;
    color: inherit;
  }
}

.abele-http-request__in-run {
  height: auto;
  padding: 0;
  color: var(--color-red);
}
.abele-http-request__compare {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}
.abele-http-request__compare-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--font-ui-small);
  color: var(--text-muted);
}

.abele-http-request__headers {
  display: grid;
  grid-template-columns: fit-content(40%) minmax(0, 1fr);
  gap: var(--size-4-2) var(--size-4-4);
  margin: 0;
  font-size: var(--font-ui-small);

  dt {
    color: var(--text-normal);
    overflow-wrap: anywhere;
  }
  dd {
    margin: 0;
    min-width: 0;
  }
}

.abele-http-request__header-value {
  background: none;
  padding: 0;
  font-size: var(--font-ui-smaller);
  color: var(--text-muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

// Nothing sent yet: one quiet line level with the request's first heading, not a block of its own.
.abele-http-request__answer > .abele-empty-state {
  display: flex;
  align-items: center;
  min-height: calc(var(--font-ui-medium) * var(--line-height-tight) + var(--size-2-2));
  padding: 0;
}

.abele-http-request__notice {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  font-size: var(--font-ui-small);
  color: var(--text-muted);

  .abele-obsidian-icon {
    height: auto;
    padding: 0;
    color: inherit;
  }
}
.abele-http-request__notice_error {
  color: var(--text-error);
}
.abele-http-request__notice_warning {
  color: var(--text-warning);
}
</style>
