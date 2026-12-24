<template>
  <!-- A saved request in its tab of the main area, read as Postman reads one: the method and the
       address on one line with Send, what the address comes to in this environment under it, the
       parts of the request as folds, and the answer below. -->
  <div class="abele-http-request" :class="{ 'abele-http-request_phone': phone }">
    <div ref="layout" class="abele-http-request__layout" :style="split">
      <div class="abele-http-request__top">
        <div v-if="collection" class="abele-http-request__collection">{{ collection }}</div>
        <div class="abele-http-request__line">
          <Dropdown
            class="abele-http-request__method"
            :class="`abele-http-method_${request.method.toLowerCase()}`"
            :options="METHODS.map((m) => ({ value: m, display: methodName(m) }))"
            :model-value="request.method"
            :aria-label="t('streamC.52a0f9b65b278850')"
            @update:model-value="
              (m: string) => emit('change', { ...request, method: m as HttpMethod })
            "
          />
          <input
            type="text"
            class="abele-http-request__url"
            :value="request.url"
            :aria-label="t('settings.nodes.address')"
            spellcheck="false"
            @change="emit('change', { ...request, url: ($event.target as HTMLInputElement).value })"
            @keydown.enter.prevent="send"
          />
          <!-- Send stays beside the address; its recording options are labelled below. -->
          <Button
            class="abele-http-request__send"
            accent
            :text="
              outcome?.kind === 'sending'
                ? t('streamC.b8ed5279e897be5d')
                : t('settings.TransferSettings.send.f6f4688f')
            "
            :loading="outcome?.kind === 'sending'"
            :disabled="!!blocked || outcome?.kind === 'sending'"
            :tooltip="
              blocked ??
              (recording && intoRecording
                ? t('streamC.b943fb892c6ec34a', { v1: environment })
                : t('streamC.74a056ddca844e78', { v1: environment }))
            "
            @click="send"
          />
        </div>
        <div class="abele-http-request__options">
          <label
            v-if="recording"
            class="abele-http-request__recording"
            @click="emit('into-recording', !intoRecording)"
          >
            <Checkbox
              class="abele-http-request__into"
              :class="{ 'abele-http-request__into_on': intoRecording }"
              :is-enabled="intoRecording"
              role="switch"
              :aria-label="t('requests.record')"
              @toggle="emit('into-recording', !intoRecording)"
            />
            <span>{{ t('requests.record') }} · {{ recording }}</span>
          </label>
          <label class="abele-http-request__timeout">
            <span>{{ t('requests.timeout') }}</span>
            <Dropdown
              :model-value="String(timeoutMs)"
              :options="
                [30000, 60000, 180000, 300000].map((ms) => ({
                  value: String(ms),
                  display: t('requests.timeoutSeconds', { seconds: ms / 1000 }),
                }))
              "
              :aria-label="t('requests.timeout')"
              @update:model-value="(value: string) => emit('timeout', Number(value))"
            />
          </label>
        </div>
        <Button
          v-if="paused || pausedAt"
          class="abele-http-request__paused"
          quiet
          wrap
          :text="
            pausedAt ? t('requests.paused', { location: pausedAt }) : t('streamC.e159b06187d369a0')
          "
          :tooltip="t('requests.openPaused')"
          @click="emit('open-debugger')"
        />
        <!-- What it goes to: the address with this environment's values put in, a key by its name. -->
        <div class="abele-http-request__resolved">
          <Icon icon="layers" size="xs" no-hover />
          <span class="abele-http-request__env">{{ environment }}</span>
          <code
            class="abele-http-request__to abele-selectable"
            :class="{ 'abele-http-request__to_missing': unknownVar }"
            >{{ resolved }}</code
          >
        </div>
        <GithubNotice v-if="saveError" :text="saveError" :retry="false">
          <!-- What was typed is not on the node: which of the two stays is the person's to say. -->
          <template v-if="unsaved" #actions>
            <Button
              :text="t('requests.takeTheirs')"
              :tooltip="t('requests.takeTheirsHint')"
              @click="emit('take-theirs')"
            />
            <Button
              :text="t('requests.keepMine')"
              :tooltip="t('requests.keepMineHint')"
              @click="emit('keep-mine')"
            />
          </template>
        </GithubNotice>
        <!-- Read from a file of the project: where, as a way back to it; an edit goes there. -->
        <div v-if="request.origin" class="abele-http-request__resolved abele-http-request__origin">
          <Icon icon="file-code" size="xs" no-hover />
          <span v-if="gone" class="abele-http-request__gone">{{
            t('requests.file.gone', { file: request.origin.file })
          }}</span>
          <a
            v-else
            href="#"
            class="abele-http-request__origin-link"
            :aria-label="t('requests.file.openLine', { line: request.origin.line })"
            @click.prevent="emit('open-origin')"
            >{{
              t('requests.file.at', { file: request.origin.file, line: request.origin.line })
            }}</a
          >
        </div>
      </div>

      <RequestParts
        :request="request"
        :captures="captures"
        :source-script="sourceScript"
        :script-problems="scriptProblems"
        @change="(changed) => emit('change', changed)"
        @send="send"
        @open-script="(name) => emit('open-script', name)"
        @pick-script="(when) => emit('pick-script', when)"
        @remove-script="(when) => emit('remove-script', when)"
        @send-first="(id) => emit('send-first', id)"
      />

      <!-- Between the request and its answer, Obsidian's own divider, as tall as the taller of the
           two: dragged, the request's side takes that width and keeps it on this device; a double
           click evens them again. -->
      <PanelResizeHandle
        class="abele-http-request__divider"
        :label="t('streamC.8eb1d1e8b5c337db')"
        v-bind="divider"
      />

      <RequestAnswer
        :recorded="recorded"
        :outcome="outcome"
        :history="history"
        :shown-send="shownSend"
        :compare-with="compareWith"
        :blocked="blocked"
        :missing-key="missingKey"
        :unsent="unsent"
        @open-run="emit('open-run')"
        @show-send="(id) => emit('show-send', id)"
        @compare="(id) => emit('compare', id)"
        @open-keys="emit('open-keys')"
        @send-first="(id) => emit('send-first', id)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { saidWords } from '@/i18n/saidWords'

// A value that cannot be sent as it is
// (a key the plugin does not have, a variable with no value) keeps Send off and says why in the
// tooltip; the address under the line shows it in red.
import { computed, nextTick, ref, watch } from 'vue'
import { Platform } from 'obsidian'
import Button from '../../obsidian/Button.vue'
import Checkbox from '../../obsidian/Checkbox.vue'
import GithubNotice from '../../github/GithubNotice.vue'
import Dropdown from '../../obsidian/Dropdown.vue'
import Icon from '../../obsidian/Icon.vue'
import PanelResizeHandle from '../../obsidian/PanelResizeHandle.vue'
import { usePanelResize } from '../../obsidian/usePanelResize'
import { VAR } from '@/requests/resolve'
import RequestAnswer from './RequestAnswer.vue'
import RequestParts from './RequestParts.vue'
import type {
  HttpEnvironment,
  HttpMethod,
  HttpOutcome,
  HttpRequest,
  HttpSend,
  HttpCapture,
} from './types'

const props = withDefaults(
  defineProps<{
    recorded?: boolean
    request: HttpRequest
    environment: string
    collection?: string
    /** The environment's values, to show what the address comes to. */
    vars?: HttpEnvironment['vars']
    outcome?: HttpOutcome
    /** Every sending of it, the latest first. */
    history?: HttpSend[]
    /** The sending whose answer is shown, when not the latest. */
    shownSend?: string
    /** An earlier sending the answer shown is compared with. */
    compareWith?: HttpSend
    /** The program being recorded now, when one is: a send may go into it. */
    recording?: string
    intoRecording?: boolean
    timeoutMs?: number
    paused?: boolean
    pausedAt?: string
    /** Why a named script cannot run, when it cannot: gone, or not made to run around requests. */
    scriptProblems?: { before?: string; after?: string }
    saveError?: string
    /** What is shown was typed here and the node did not take it. */
    unsaved?: boolean
    /** Values earlier answers give it, for a request read from a file of the project. */
    sourceScript?: string
    captures?: HttpCapture[]
    /** The file it was read from is no longer there; its last answer is still shown. */
    gone?: boolean
  }>(),
  {
    saveError: undefined,
    unsaved: false,
    sourceScript: undefined,
    vars: () => [],
    collection: undefined,
    outcome: undefined,
    history: () => [],
    shownSend: undefined,
    compareWith: undefined,
    recording: undefined,
    intoRecording: false,
    timeoutMs: 300000,
    paused: false,
    pausedAt: undefined,
    scriptProblems: () => ({}),
    captures: () => [],
    gone: false,
  }
)
const emit = defineEmits<{
  (e: 'change', request: HttpRequest): void
  (e: 'send'): void
  /** Which version of a request that was not saved stays. */
  (e: 'take-theirs'): void
  (e: 'keep-mine'): void
  (e: 'timeout', ms: number): void
  (e: 'open-debugger'): void
  (e: 'open-run'): void
  (e: 'open-script', name: string): void
  /** The picker of `@request` scripts, for the script run before it goes or after it comes back. */
  (e: 'pick-script', when: 'before' | 'after'): void
  (e: 'remove-script', when: 'before' | 'after'): void
  (e: 'into-recording', on: boolean): void
  (e: 'show-send', id: string): void
  (e: 'compare', id: string | undefined): void
  /** The settings where this device's keys are kept. */
  (e: 'open-keys'): void
  /** The file it was read from, at its line. */
  (e: 'open-origin'): void
  /** The request an earlier answer is wanted from, sent first. */
  (e: 'send-first', id: string): void
}>()

const phone = Platform.isPhone
/** The request side's width in a wide tab, on this device. */
const HTTP_SPLIT_KEY = 'abele-http-request-width'
const METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
// On a phone the method is said as the list of requests says it, so the address keeps its room.
const methodName = (m: HttpMethod) =>
  phone && m === 'DELETE' ? 'DEL' : phone && m === 'OPTIONS' ? 'OPT' : m

const layout = ref<HTMLElement>()
// The answer keeps at least as much room as the request may be narrowed to.
const { divider } = usePanelResize(layout, HTTP_SPLIT_KEY, 30, 22)
// The width as the divider holds it, so a drag starts from what is drawn; until the tab has been
// measured the two sides share it evenly.
const split = computed(() =>
  divider.value.max > 0 ? { '--abele-panel-width': `${divider.value.current}px` } : undefined
)

/** A variable of the address this environment has no value for. */
const unknownVar = computed(() =>
  [...props.request.url.matchAll(VAR)]
    .map((m) => m[1])
    .find(
      (name) =>
        !props.vars.some((v) => v.key === name) &&
        !props.captures.some((c) => c.expression === name)
    )
)
/** An earlier answer it takes a value from, when that request was not sent yet. */
const unsent = computed(() => props.captures.find((c) => c.value === undefined))
/** Why it cannot go as it is, in words for the tooltip. */
const blocked = computed(() => {
  if (props.saveError) return props.saveError
  const missing = [...props.request.params, ...props.request.headers].find(
    (p) => !p.off && p.missing
  )
  if (missing) return missing.missing && saidWords(missing.missing)
  if (unsent.value) return t('requests.capture.blocked', { name: unsent.value.from.name })
  if (props.gone) return t('requests.file.gone', { file: props.request.origin?.file ?? '' })
  return unknownVar.value
    ? t('streamC.c63d84f2d189cdf0', { v1: String(unknownVar.value), v2: String(props.environment) })
    : undefined
})
/** A key this device does not have, by name, when that is what keeps it from going. */
const missingKey = computed(() =>
  [...props.request.params, ...props.request.headers].some((p) => !p.off && p.missing && p.secret)
)
const resolved = computed(() => {
  const query = props.request.params
    .filter((p) => !p.off)
    .map((p) => `${p.key}=${p.value}`)
    .join('&')
  const url = props.request.url.replace(
    VAR,
    (whole, name: string) =>
      props.vars.find((v) => v.key === name)?.value ??
      props.captures.find((c) => c.expression === name)?.value ??
      whole
  )
  return query ? `${url}?${query}` : url
})

function send() {
  if (!blocked.value && props.outcome?.kind !== 'sending') emit('send')
}

watch(
  () => props.pausedAt || props.paused,
  async (paused) => {
    if (!phone || !paused) return
    await nextTick()
    layout.value?.querySelector<HTMLElement>('.abele-http-request__paused')?.scrollIntoView?.({
      block: 'center',
      behavior: 'auto',
    })
  }
)
</script>

<style lang="scss">
.abele-http-request {
  container-type: inline-size;
  padding: var(--size-4-4) var(--size-4-6);
}

// The request and its answer one under the other; in a wide tab side by side, as Postman lays
// them, so the answer is in sight however long the request is.
.abele-http-request__top,
.abele-http-request__parts,
.abele-http-request__answer {
  margin-bottom: var(--size-4-4);
}
@container (min-width: 44em) {
  .abele-http-request__layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--size-4-8) minmax(0, 1fr);
    grid-template-areas: 'top top top' 'parts divider answer';
    align-items: start;
  }
  .abele-http-request__top {
    grid-area: top;
  }
  .abele-http-request__parts {
    grid-area: parts;
  }
  .abele-http-request__layout {
    grid-template-columns: var(--abele-panel-width, minmax(0, 1fr)) var(--size-4-8) minmax(0, 1fr);
  }
  // Obsidian's divider, its hairline always drawn as between two panes, in the middle of the gap
  // and as tall as the taller side; the whole gap takes the drag, wide enough for a finger.
  // Obsidian hides a last leaf's handles by five classes; this one is inside the leaf.
  .abele-http-request
    .abele-http-request__layout
    > .workspace-leaf-resize-handle.abele-panel-resize-handle.abele-http-request__divider {
    --abele-divider-line: var(--divider-color);
    display: block;
    position: relative;
    inset: auto;
    grid-area: divider;
    align-self: stretch;
    width: auto;
    height: auto;
    margin: 0;
    border: none;
    background: linear-gradient(var(--abele-divider-line), var(--abele-divider-line)) center /
      var(--divider-width) 100% no-repeat;
    cursor: col-resize;
    touch-action: none;

    &:hover,
    &:focus-visible {
      --abele-divider-line: var(--divider-color-hover);
      background-size: var(--divider-width-hover) 100%;
    }
    &.is-active {
      --abele-divider-line: var(--color-accent);
      background-size: var(--divider-width-hover) 100%;
    }
  }
  .abele-http-request__layout > .abele-http-request__answer {
    grid-area: answer;
    padding-top: 0;
    border-top: none;
  }
}

.abele-http-request__divider {
  display: none;
}

.abele-http-request__top {
  display: flex;
  flex-direction: column;
  gap: var(--size-4-2);
}

.abele-http-request__options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--size-4-2) var(--size-4-4);
  font-size: var(--font-ui-small);
  color: var(--text-muted);
}
.abele-http-request__collection {
  font-size: var(--font-ui-small);
  color: var(--text-muted);
  overflow-wrap: anywhere;
}
.abele-http-request__recording,
.abele-http-request__timeout {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
  min-width: 0;
}
.abele-http-request__recording > span {
  overflow-wrap: anywhere;
}
.abele-http-request__paused {
  align-self: flex-start;
}

.abele-http-request__line {
  display: flex;
  align-items: center;
  gap: var(--size-4-2);
}

.abele-http-request__method {
  flex: 0 0 auto;
  font-family: var(--font-monospace);
  font-weight: var(--font-semibold);
}

.abele-http-request__url {
  flex: 1 1 auto;
  min-width: 0;
  font-family: var(--font-monospace);
}

.abele-http-request__send {
  flex: 0 0 auto;
}

.abele-http-request__resolved {
  display: flex;
  align-items: center;
  gap: var(--size-2-2);
  min-width: 0;
  // From the method's frame, the column's edge.
  font-size: var(--font-ui-smaller);
  color: var(--text-faint);

  .abele-obsidian-icon {
    height: auto;
    padding: 0;
    color: inherit;
  }
}

.abele-http-request__origin {
  margin-top: var(--size-2-2);
}
.abele-http-request__origin-link {
  color: var(--text-muted);
  text-decoration: none;

  &:hover {
    color: var(--text-accent);
    text-decoration: underline;
  }
}
.abele-http-request__gone {
  color: var(--text-faint);
}
.abele-http-request__env {
  flex: 0 0 auto;
  color: var(--text-muted);
}

.abele-http-request__to {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  background: none;
  padding: 0;
  color: var(--text-muted);
}

.abele-http-request__to_missing {
  color: var(--text-error);
}

.abele-http-request__rows {
  display: flex;
  flex-direction: column;
}

.abele-http-request__into {
  flex: 0 0 auto;
}
// On, the recording's own red: the same code as the dot of a recording in the Debug view.
.abele-http-request__into_on {
  color: var(--color-red);
}
// On a phone too the method, the address and Send are one line, as a browser's address bar is:
// a long address scrolls inside its field and is read in full on the line under it.
.abele-http-request_phone {
  padding: var(--size-4-3) var(--size-4-4);
  padding-block-end: calc(
    var(--navbar-height, 0px) + var(--navbar-bottom-offset, 0px) + var(--size-4-3)
  );

  .abele-http-request__line {
    gap: var(--size-4-1);
  }
  .abele-http-request__resolved {
    margin-top: 0;
  }
  // The script's name on its line and the moment it runs under it, as the quick switcher puts
  // a note's folder, so a long name never squeezes it into a column.
  .abele-http-request__script .abele-tree-item__inner {
    flex-wrap: wrap;
  }
  .abele-http-request__script .abele-tree-item__text {
    flex: 1 1 0;
  }
  .abele-http-request__script .abele-tree-item__note {
    flex-basis: 100%;
    padding-inline-start: calc(var(--icon-xs) + var(--size-4-1));
  }
}
</style>
