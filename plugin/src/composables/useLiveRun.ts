import { onBeforeUnmount, watch } from 'vue'
import { uiTimers } from '@/helpers/viewDocument'
import { RunStorage, type RunFile } from '@/ai/RunStorage'

/** How often a run on screen is read again while it works. */
const REFRESH_MS = 1000

/** Hands over a delegated run as it stands, again and again, for as long as `wanted` holds. */
export function useLiveRun(
  runId: () => string,
  wanted: () => boolean,
  show: (run: RunFile) => void,
  /** It is no longer at work in this window: what its file holds is the last word. */
  ended?: () => void
): void {
  let timer: number | null = null
  const stop = () => {
    if (timer !== null) uiTimers.clearInterval(timer)
    timer = null
  }
  watch(
    wanted,
    (on) => {
      stop()
      if (!on) return
      timer = uiTimers.setInterval(() => {
        const run = RunStorage.getInstance().current(runId())
        if (run) return show(run)
        stop()
        ended?.()
      }, REFRESH_MS)
    },
    { immediate: true }
  )
  onBeforeUnmount(stop)
}
