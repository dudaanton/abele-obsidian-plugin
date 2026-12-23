/**
 * On a phone the chat shrinks by the part of Obsidian's `--keyboard-height` that reaches past
 * the room under its panel (`--abele-bottom-gap`). That room was measured once, on mount, and a
 * chat mounted in a panel not on screen — a closed drawer, another tab of it — measured the
 * whole window: the keyboard never reached the chat and the composer stayed under it until the
 * app was restarted (2026-09-27, iPhone). Here the phone's layout is simulated: a panel laid out
 * nowhere at mount, then on screen, and Obsidian's keyboard events on the window.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref, nextTick } from 'vue'
import { Platform } from 'obsidian'
import AiChat from '@/components/AiChat.vue'
import { ChatService } from '@/ai/ChatService'
import { AbeleConfig } from '@/services/AbeleConfig'
import { DEFAULT_AI_SETTINGS, type ChatMessage } from '@/ai/types'
import { bottomGapOf } from '@/composables/useChatKeyboardGap'
import { useVault } from '../helpers/testEnv'
import { fakeChatSession } from '../helpers/fakeChatSession'

const WINDOW_HEIGHT = 852
/** Where the drawer's panel ends on the phone; its bar and the home indicator are below. */
const PANEL_BOTTOM = 744

let panel: HTMLElement
let panelShown = false
const mounted: Array<ReturnType<typeof mount>> = []

function rect(top: number, bottom: number): DOMRect {
  return {
    top,
    bottom,
    height: bottom - top,
    left: 0,
    right: 393,
    width: 393,
    x: 0,
    y: top,
  } as DOMRect
}

beforeEach(() => {
  useVault([])
  AbeleConfig.getInstance().ai = { ...DEFAULT_AI_SETTINGS }
  const service = ChatService.getInstance()
  service.tabOrder.value = ['tab-a']
  service.activeTabId.value = 'tab-a'
  service.pendingInput.value = null
  vi.spyOn(service, 'ensureInitialized').mockImplementation(() => {})
  vi.spyOn(service, 'activeSession', 'get').mockReturnValue({
    value: fakeChatSession({ messages: ref<ChatMessage[]>([]), kind: 'chat' }),
  } as never)
  ;(Platform as { isMobile: boolean }).isMobile = true
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(WINDOW_HEIGHT)

  // The leaf's content box: positioned, as Obsidian's is, so the chat is laid out in it.
  panelShown = false
  panel = document.body.createDiv({ cls: 'workspace-leaf-content' })
  panel.style.position = 'relative'
  panel.getBoundingClientRect = () => (panelShown ? rect(59, PANEL_BOTTOM) : rect(0, 0))
})

afterEach(() => {
  for (const w of mounted.splice(0)) w.unmount()
  panel.remove()
  ;(Platform as { isMobile: boolean }).isMobile = false
  vi.restoreAllMocks()
})

const open = () => {
  const host = panel.createDiv()
  const wrapper = mount(AiChat, { attachTo: host })
  mounted.push(wrapper)
  return wrapper
}
const chat = (w: ReturnType<typeof open>) => w.get('.abele-ai-chat').element as HTMLElement
const gap = (w: ReturnType<typeof open>) => chat(w).style.getPropertyValue('--abele-bottom-gap')

describe('the room under the chat, for the keyboard', () => {
  it('follows the panel to the window bottom and back without a window event', async () => {
    const observers = new Map<Element, () => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly notify: () => void) {}
        observe(target: Element) {
          observers.set(target, this.notify)
        }
        unobserve(target: Element) {
          observers.delete(target)
        }
        disconnect() {
          for (const [target, notify] of observers)
            if (notify === this.notify) observers.delete(target)
        }
      }
    )
    try {
      let bottom = WINDOW_HEIGHT - 52
      panel.getBoundingClientRect = () => rect(59, bottom)
      const wrapper = open()
      await nextTick()
      expect(gap(wrapper)).toBe('52px')
      bottom = WINDOW_HEIGHT
      observers.get(panel)?.()
      expect(gap(wrapper)).toBe('0px')
      bottom -= 52
      observers.get(panel)?.()
      expect(gap(wrapper)).toBe('52px')

      const replacement = panel.createDiv()
      replacement.style.position = 'relative'
      replacement.getBoundingClientRect = () => rect(59, WINDOW_HEIGHT)
      replacement.append(chat(wrapper).parentElement!)
      await vi.waitFor(() => expect(gap(wrapper)).toBe('0px'))
      expect(observers.has(panel)).toBe(false)
      expect(observers.has(replacement)).toBe(true)
      wrapper.unmount()
      mounted.length = 0
      expect(observers.has(replacement)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('measures a shifted panel again when the keyboard closes', async () => {
    const wrapper = open()
    await nextTick()
    panelShown = true
    window.dispatchEvent(new Event('keyboardDidHide'))
    expect(gap(wrapper)).toBe('108px')
  })

  it('is read off the panel it is laid out in', () => {
    panelShown = true
    const el = panel.createDiv()
    expect(bottomGapOf(el)).toBe(WINDOW_HEIGHT - PANEL_BOTTOM)
  })

  it('is not read off a panel that is not laid out', () => {
    const el = panel.createDiv()
    expect(bottomGapOf(el)).toBeNull()
  })

  it('is measured on mount when the panel is on screen', async () => {
    panelShown = true
    const wrapper = open()
    await nextTick()
    await nextTick()
    expect(gap(wrapper)).toBe('108px')
  })

  it('is not taken from a panel mounted off screen, and is measured when the composer is focused', async () => {
    const wrapper = open()
    await nextTick()
    await nextTick()
    // Nothing kept from a panel laid out nowhere — the whole window read as the gap before.
    expect(gap(wrapper)).toBe('')

    const composer = wrapper.get('.abele-chat-input__textarea').element as HTMLTextAreaElement
    composer.blur() // the chat put the cursor there itself on mount
    panelShown = true
    composer.focus()
    await nextTick()

    expect(gap(wrapper)).toBe('108px')
    expect(chat(wrapper).classList.contains('abele-keyboard-open')).toBe(true)
  })

  it('is measured again when Obsidian says the keyboard is coming up', async () => {
    const wrapper = open()
    await nextTick()
    panelShown = true

    window.dispatchEvent(new Event('keyboardWillShow'))

    expect(gap(wrapper)).toBe('108px')
  })

  it('stops listening to the keyboard once the chat is gone', async () => {
    const wrapper = open()
    const el = chat(wrapper)
    await nextTick()
    wrapper.unmount()
    mounted.length = 0
    panelShown = true

    window.dispatchEvent(new Event('keyboardWillShow'))

    expect(el.style.getPropertyValue('--abele-bottom-gap')).toBe('')
  })
})

it('reserves the larger of the floating sidebar bar and keyboard even if focus stays put', async () => {
  panel.classList.add('workspace-drawer')
  document.body.classList.add('is-sidebar-web-view', 'has-native-chrome', 'is-phone')
  try {
    panelShown = true
    const wrapper = open()
    await nextTick()
    const inset = chat(wrapper).style.getPropertyValue('--abele-sidebar-inset')
    expect(inset).toContain('max(var(--native-toolbar-clearance')
    expect(inset).toContain('var(--keyboard-height')
    expect(inset).not.toContain('mobile-toolbar-height')
  } finally {
    document.body.classList.remove('is-sidebar-web-view', 'has-native-chrome', 'is-phone')
  }
})

it('rebinds keyboard measurements when the host adopts an existing chat into a drawer', async () => {
  const frame = document.createElement('iframe')
  document.body.append(frame)
  const doc = frame.contentDocument!
  doc.body.className = 'is-phone is-sidebar-web-view has-native-chrome'
  let migrate: ((win: Window) => void) | undefined
  const stop = vi.fn()
  const prior = HTMLElement.prototype.onWindowMigrated
  HTMLElement.prototype.onWindowMigrated = function (listener) {
    if (this.classList.contains('abele-ai-chat')) migrate = listener
    return stop
  }
  try {
    panel.classList.add('workspace-drawer')
    const wrapper = open()
    await nextTick()
    doc.body.append(panel)
    migrate?.(frame.contentWindow!)
    await nextTick()
    expect(chat(wrapper).style.getPropertyValue('--abele-sidebar-inset')).toContain(
      '--keyboard-height'
    )
    wrapper.unmount()
    mounted.length = 0
    expect(stop).toHaveBeenCalled()
  } finally {
    HTMLElement.prototype.onWindowMigrated = prior
    frame.remove()
  }
})
