<template>
  <Teleport v-if="wrapper" :to="wrapper">
    <slot :id="id" :scope="modal?.scope" class="abele-modal" />
  </Teleport>
  <Teleport v-if="footer" :to="footer">
    <slot name="footer" />
  </Teleport>
</template>

<script setup lang="ts">
import { genid } from '@/helpers/vueUtils'
import { GlobalStore } from '@/stores/GlobalStore'
import { ShellModal, type ShellSize } from '@/modal/ShellModal'
import { onBeforeMount, onMounted, onUnmounted, ref, shallowRef, useSlots, watch } from 'vue'

/**
 * A dialog: the shell (`ShellModal`) with its body and its pinned row as slots. The body scrolls
 * between the title and the `footer` slot, the dialog fits the screen, and the field being typed
 * into stays above a phone's keyboard — for every dialog alike.
 */
const props = defineProps<{
  title?: string
  /** Clip the title to one line and show its full text on hover. */
  singleLineTitle?: boolean
  /** A form's Cancel/Close is the dismiss action instead of the native header button. */
  closeInFooter?: boolean
  /** Dirty forms may refuse Escape, backdrop and the close button alike. */
  canClose?: () => boolean | Promise<boolean>
  /**
   * `wide` for a form that needs more than Obsidian's default column; `tall` for a body that
   * fills the height the dialog is allowed and scrolls inside it rather than growing it;
   * `full` for something that wants every bit of room a dialog may have, a diagram viewed
   * full screen.
   */
  size?: ShellSize
  /**
   * Obsidian's own `mod-lg` and nothing else, for a short dialog that should still be their sheet
   * on a phone — full width, pinned to the bottom, its top edge and close button placed by their
   * rules. Every rule they have for `mod-lg` is a phone rule, so on a desktop the dialog stays
   * sized to what it holds; `tall` and `full` ask for it already.
   */
  phoneSheet?: boolean
  /** Let a short phone sheet follow its content while keeping the host's sheet placement. */
  contentSized?: boolean
  /** Extra classes on the dialog, for its own rules and for a test to find it by. */
  modalClass?: string | string[]
}>()

// Native dialogs reach the host app and vault; Vue only needs their identity.
const modal = shallowRef<ShellModal | null>(null)
watch(
  () => [props.title, props.singleLineTitle] as const,
  ([title, singleLine]) => {
    const shell = modal.value
    if (!shell) return
    shell.setTitle(title ?? '')
    shell.modalEl.classList.toggle('abele-modal_single-line-title', Boolean(singleLine))
    if (singleLine && title) shell.titleEl.title = title
    else shell.titleEl.removeAttribute('title')
  }
)
let unmounting = false

const id = ref(genid())
// Teleport by element, not by selector: a modal opened from the settings window
// lives in that window's document, which `document.querySelector` never sees.
const wrapper = shallowRef<HTMLElement | null>(null)
/**
 * The row under the body, for a form's buttons: the body scrolls and this stays in sight. Given
 * as the `footer` slot; a dialog without one has no row.
 */
const footer = shallowRef<HTMLElement | null>(null)
const slots = useSlots()

onBeforeMount(() => {
  const { app } = GlobalStore.getInstance()

  modal.value = new (class extends ShellModal {
    checkingClose = false
    close(): void {
      if (!props.canClose || destroying) {
        super.close()
        return
      }
      if (this.checkingClose) return
      this.checkingClose = true
      void Promise.resolve(props.canClose())
        .then((allowed) => {
          if (allowed) super.close()
        })
        .finally(() => {
          this.checkingClose = false
        })
    }
    onClose(): void {
      super.onClose()
      if (!unmounting) emit('close')
    }
  })(app, {
    title: props.title,
    size: props.size ?? 'default',
    footer: !!slots.footer,
    closeInFooter: props.closeInFooter,
    cls: props.modalClass ? [props.modalClass].flat() : [],
  })

  if (props.singleLineTitle) {
    modal.value.modalEl.addClass('abele-modal_single-line-title')
    if (props.title) modal.value.titleEl.title = props.title
  }
  modal.value.modalEl.addClass('abele-modal')
  if (props.phoneSheet) modal.value.modalEl.addClass('mod-lg')
  if (props.contentSized) modal.value.modalEl.addClass('abele-modal_content-sized')
  const el = modal.value.bodyEl
  el.id = id.value
  wrapper.value = el
  footer.value = modal.value.footerEl

  modal.value.open()
})

onMounted(() => {
  if (wrapper.value) emit('expose-id', id.value, wrapper.value)
})

let destroying = false
onUnmounted(() => {
  unmounting = true
  destroying = true
  modal.value?.close()
  modal.value = null
})

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'expose-id', id: string, body: HTMLElement): void
}>()
</script>

<style lang="scss">
body.is-phone .modal.mod-lg.abele-modal_content-sized {
  height: auto;
}

// Keep native phone title typography, reserving space for both touch-sized controls.
body.is-phone .modal.abele-modal .modal-title {
  max-width: calc(100% - (var(--touch-size-m) + var(--size-4-2)) * 2);
  white-space: normal;
  overflow: visible;
  overflow-wrap: anywhere;
  text-overflow: clip;
}

.modal.abele-modal.abele-modal_single-line-title .modal-title,
body.is-phone .modal.abele-modal.abele-modal_single-line-title .modal-title {
  // The host positions its controls outside the title's flow on both layouts.
  --abele-modal-title-gutter: calc(
    var(--touch-size-m, var(--size-4-10)) + var(--size-4-2) + var(--frame-right-space, 0px) +
      var(--frame-ribbon-right, 0px)
  );
  box-sizing: border-box;
  max-width: calc(100% - 2 * var(--abele-modal-title-gutter));
  margin-inline: auto;
  white-space: nowrap;
  overflow-wrap: normal;
  overflow: hidden;
  text-overflow: ellipsis;
}

/**
 * A dialog’s answer row stays visible while the body scrolls.
 * A dialog's answer row, `abele-modal__actions` on the element that holds its buttons: kept at
 * the bottom of the dialog while what is above it scrolls. A list of twenty long paths or three
 * choices with a name field under them is taller than a phone, and the buttons at the end of it
 * were under the bottom edge — on a desktop too, for the long list — where nobody looks for them.
 * Obsidian scrolls the dialog itself, so the row sticks to the bottom of that, the way the script
 * form's does. Only inside a dialog: the same block on a settings tab scrolls with the tab.
 *
 * The offset is the dialog's own bottom padding, which text would otherwise show through as it
 * scrolls past; the row reaches the edge and carries the padding itself. Their phone sheet has
 * none, and the home indicator's inset instead.
 */
.abele-modal__body .abele-modal__actions {
  position: sticky;
  bottom: calc(var(--size-4-4) * -1);
  z-index: 1;
  padding: var(--size-4-3) 0 var(--size-4-4);
  border-top: 1px solid var(--background-modifier-border);
  background-color: var(--modal-background, var(--background-primary));
}

body.is-phone .modal.mod-lg .abele-modal__body .abele-modal__actions {
  bottom: 0;
  padding-bottom: max(var(--size-4-4), var(--safe-area-inset-bottom));
}
</style>
