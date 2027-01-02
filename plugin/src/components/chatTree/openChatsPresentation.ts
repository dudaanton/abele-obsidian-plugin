import { shallowRef, type InjectionKey, type Ref } from 'vue'
import { ChatActivityIndex } from '@/chats/ChatActivityIndex'
import { uiTimers } from '@/helpers/viewDocument'
import { GlobalStore } from '@/stores/GlobalStore'
import type { App } from 'obsidian'

export const OPEN_CHATS_VISIBLE: InjectionKey<Ref<boolean> | null> = Symbol('open-chats-visible')

const indexes = new WeakMap<App, ChatActivityIndex>()
export function openChatsActivity() {
  const { app } = GlobalStore.getInstance()
  let index = indexes.get(app)
  if (!index) {
    const key = 'abele-open-chats-seen'
    const stored: unknown = app.loadLocalStorage(key)
    const marksKey = 'abele-open-chats-watermarks'
    const marks: unknown = app.loadLocalStorage(marksKey)
    const firstUse: unknown = app.loadLocalStorage('abele-open-chats-first-use')
    index = new ChatActivityIndex(
      Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [],
      (ids) => app.saveLocalStorage(key, ids),
      typeof firstUse === 'number' ? firstUse : 0,
      Array.isArray(marks)
        ? marks.filter(
            (mark): mark is [string, number] =>
              Array.isArray(mark) && typeof mark[0] === 'string' && Number.isFinite(mark[1])
          )
        : [],
      (next) => app.saveLocalStorage(marksKey, next)
    )
    indexes.set(app, index)
  }
  return index
}

export function startOpenChatsActivity(app: App) {
  const key = 'abele-open-chats-first-use'
  const stored: unknown = app.loadLocalStorage(key)
  const at = typeof stored === 'number' && stored > 0 ? stored : Date.now()
  if (at !== stored) app.saveLocalStorage(key, at)
  openChatsActivity().start(at)
}

export const activityNow = shallowRef(Date.now())
let visiblePanes = 0
let clock: number | undefined
export function retainActivityClock() {
  if (++visiblePanes === 1) {
    activityNow.value = Date.now()
    clock = uiTimers.setInterval(() => (activityNow.value = Date.now()), 60_000)
  }
  return () => {
    if (--visiblePanes === 0) uiTimers.clearInterval(clock)
  }
}
