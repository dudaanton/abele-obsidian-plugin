import { watch, type Ref } from 'vue'
import { Platform } from 'obsidian'
import { followViewWindow } from '@/helpers/viewDocument'
import { acknowledgeOpenChat, openChatsUsed } from './openChatsPresentation'

/** Only a result that has reached the displayed conversation's viewport is seen. */
export function useSeenChatResult(
  viewport: Ref<HTMLElement | null | undefined>,
  result: () =>
    | {
        chat: string
        completion: string
        identity?: string
        at?: number
        path?: string
        verifyMessage?: boolean
      }
    | undefined
) {
  if (Platform.isMobile) return
  watch(
    () => (openChatsUsed.value ? viewport.value : null),
    (element, _, cleanup) => {
      if (!element) return
      cleanup(
        followViewWindow(element, (win) => {
          let frame = 0
          const check = () => {
            win.cancelAnimationFrame(frame)
            frame = win.requestAnimationFrame(() => {
              const shown = result()
              if (
                !shown ||
                !element.isConnected ||
                !win.document.hasFocus() ||
                win.document.visibilityState === 'hidden' ||
                !element.clientHeight ||
                !element.getClientRects().length ||
                element.scrollHeight - element.scrollTop - element.clientHeight > 8
              )
                return
              if (shown.verifyMessage) {
                const message = element.querySelector(
                  '[data-message-id="' + CSS.escape(shown.completion) + '"]'
                )
                if (!message) return
                const bounds = message.getBoundingClientRect()
                const view = element.getBoundingClientRect()
                if (bounds.bottom <= view.top || bounds.top >= view.bottom) return
              }
              acknowledgeOpenChat(
                shown.chat,
                shown.completion,
                shown.identity,
                shown.at,
                shown.path
              )
            })
          }
          const stop = watch(result, check, { flush: 'post', immediate: true })
          const observer = new ResizeObserver(check)
          observer.observe(element)
          element.addEventListener('scroll', check, { passive: true })
          win.addEventListener('focus', check)
          win.document.addEventListener('visibilitychange', check)
          return () => {
            stop()
            observer.disconnect()
            win.cancelAnimationFrame(frame)
            element.removeEventListener('scroll', check)
            win.removeEventListener('focus', check)
            win.document.removeEventListener('visibilitychange', check)
          }
        })
      )
    },
    { flush: 'post', immediate: true }
  )
}
